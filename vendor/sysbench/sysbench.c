/*
 * sysbench CPU test, ported to a standalone binary for DSIX.
 *
 * This is the cpu test from sysbench 1.0.20 (src/tests/cpu/sb_cpu.c,
 * GPL-2.0-or-later), reduced to what the DSIX runtime can actually run:
 * no Lua, no threads, no OLTP.  The benchmark loop itself is copied
 * verbatim so the number is comparable with a native sysbench built from
 * the same release:
 *
 *   for (c = 3; c < max_prime; c++) {
 *     t = sqrt((double)c);
 *     for (l = 2; l <= t; l++)
 *       if (c % l == 0) break;
 *     if (l > t) n++;
 *   }
 *
 * Options, defaults and the report format follow sysbench so that
 * "events per second" means the same thing on both sides.
 *
 * DSIX is single threaded: --threads must be 1.  Anything else exits
 * with an explanation instead of quietly pretending to parallelise.
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <math.h>
#include <time.h>
#include <errno.h>


static unsigned int max_prime = 10000;
static double time_limit = 10.0;
static uint64_t events_limit = 0;
static unsigned int percentile = 95;
static unsigned int threads = 1;
static int report_interval = 0;

/* The loop below has no side effects, so an optimising compiler is free
 * to delete it (clang lowers sqrt() to the f64.sqrt instruction and the
 * whole benchmark disappears: 2.4 million "events per second").  Keep the
 * result observable; one store per event changes nothing measurable. */
static volatile unsigned long long prime_sink;

/* ---------------------------------------------------------------- time */

static double now_seconds(void)
{
	struct timespec ts;
	clock_gettime(CLOCK_MONOTONIC, &ts);
	return (double) ts.tv_sec + (double) ts.tv_nsec / 1e9;
}

/* ------------------------------------------------------------ the test */

/*
 * One "event": count the primes below max_prime.  Kept byte-for-byte
 * compatible with cpu_execute_event() in sysbench 1.0.20.
 */
static int cpu_execute_event(void)
{
	unsigned long long c;
	unsigned long long l;
	double t;
	unsigned long long n = 0;

	for (c = 3; c < max_prime; c++) {
		t = sqrt((double) c);
		for (l = 2; l <= t; l++)
			if (c % l == 0)
				break;
		if (l > t)
			n++;
	}

	prime_sink = n;
	return 0;
}

/* ------------------------------------------------------------- report */

static int cmp_double(const void *a, const void *b)
{
	double x = *(const double *) a, y = *(const double *) b;
	return (x < y) ? -1 : (x > y) ? 1 : 0;
}

static void usage(const char *argv0)
{
	printf(
"Usage:\n"
"  %s [options] cpu run\n"
"\n"
"The cpu test is the only one this build has (sysbench 1.0.20, wasm).\n"
"\n"
"Options:\n"
"  --cpu-max-prime=N       upper limit for primes generator [10000]\n"
"  --time=N                limit for total execution time in seconds [10]\n"
"  --events=N              limit for total number of events [0 = no limit]\n"
"  --threads=N             number of threads to use [1: wasm is single threaded]\n"
"  --percentile=N          percentile to report [95]\n"
"  --report-interval=N     ignored: this build runs one event at a time\n"
"  --version               print the version and exit\n"
"  --help                  print this help and exit\n", argv0);
}

int main(int argc, char **argv)
{
	const char *test = NULL, *command = NULL;
	int i, verbose = 0;
	uint64_t events = 0, cap = 1024;
	double *lat = malloc(cap * sizeof(double));
	double total = 0, lmin = 0, lmax = 0, lsum = 0, pct = 0;
	double started, ended;
	char *endp;

	for (i = 1; i < argc; i++) {
		const char *a = argv[i];
		long val;
		if (strcmp(a, "--help") == 0 || strcmp(a, "-h") == 0) {
			usage(argv[0]);
			return 0;
		}
		if (strcmp(a, "--version") == 0 || strcmp(a, "-V") == 0) {
			printf("sysbench 1.0.20 (using DSIX wasm, no LuaJIT)\n");
			return 0;
		}
		if (strncmp(a, "--cpu-max-prime=", 16) == 0) {
			val = strtol(a + 16, &endp, 10);
			if (val <= 0) {
				fprintf(stderr, "FATAL: Invalid value of cpu-max-prime: %ld.\n", val);
				return 1;
			}
			max_prime = (unsigned int) val;
			continue;
		}
		if (strncmp(a, "--time=", 7) == 0) {
			time_limit = strtod(a + 7, &endp);
			if (time_limit < 0) {
				fprintf(stderr, "FATAL: Invalid time limit.\n");
				return 1;
			}
			continue;
		}
		if (strncmp(a, "--events=", 9) == 0) {
			events_limit = strtoull(a + 9, &endp, 10);
			continue;
		}
		if (strncmp(a, "--threads=", 10) == 0) {
			threads = (unsigned int) strtoul(a + 10, &endp, 10);
			continue;
		}
		if (strncmp(a, "--percentile=", 13) == 0) {
			percentile = (unsigned int) strtoul(a + 13, &endp, 10);
			continue;
		}
		if (strncmp(a, "--report-interval=", 18) == 0) {
			report_interval = (int) strtol(a + 18, &endp, 10);
			continue;
		}
		if (strncmp(a, "--verbosity=", 12) == 0 || strcmp(a, "--debug") == 0) {
			verbose++;
			continue;
		}
		if (a[0] == '-') {
			fprintf(stderr, "FATAL: unknown option '%s'\n", a);
			return 1;
		}
		if (!test)
			test = a;
		else if (!command)
			command = a;
	}

	if (!test || strcmp(test, "cpu") != 0) {
		usage(argv[0]);
		fprintf(stderr, "\nsysbench: only the \"cpu\" test is available here.\n");
		return 1;
	}
	if (!command || strcmp(command, "run") != 0) {
		if (command && (strcmp(command, "prepare") == 0 || strcmp(command, "cleanup") == 0)) {
			printf("sysbench 1.0.20 (using DSIX wasm, no LuaJIT)\n\n");
			printf("The cpu test needs no preparation.\n");
			return 0;
		}
		usage(argv[0]);
		return 1;
	}
	if (threads != 1) {
		fprintf(stderr,
			"FATAL: --threads=%u is not available: this build is wasm without\n"
			"       pthreads.  Run with --threads=1 and compare against a native\n"
			"       sysbench run with the same setting.\n", threads);
		return 1;
	}

	if (events_limit > 0)
		time_limit = 0;

	printf("sysbench 1.0.20 (using DSIX wasm, no LuaJIT)\n\n");
	printf("Running the test with following options:\n");
	printf("Number of threads: %u\n", threads);
	printf("Initializing random number generator from current time\n\n\n");
	printf("Initializing worker threads...\n\n");
	printf("Threads started!\n\n");

	started = now_seconds();
	for (;;) {
		double t0 = now_seconds();
		cpu_execute_event();
		double dt = now_seconds() - t0;

		if (events == cap) {
			cap *= 2;
			lat = realloc(lat, cap * sizeof(double));
		}
		lat[events] = dt;
		events++;
		total += dt;
		if (events == 1 || dt < lmin) lmin = dt;
		if (dt > lmax) lmax = dt;
		lsum += dt;

		ended = now_seconds();
		if (events_limit > 0 ? events >= events_limit : (ended - started) >= time_limit)
			break;
		if (report_interval > 0 && verbose && ((int) (ended - started) % report_interval) == 0)
			; /* no per-interval reporting: one event at a time */
	}
	ended = now_seconds();

	total = ended - started;
	if (percentile > 0) {
		unsigned idx;
		qsort(lat, (size_t) events, sizeof(double), cmp_double);
		idx = (unsigned) ((double) (events - 1) * (double) percentile / 100.0);
		pct = lat[idx];
	}

	printf("CPU speed:\n");
	printf("    events per second: %8.2f\n", (double) events / total);
	printf("\n");
	printf("General statistics:\n");
	printf("    total time:                          %.4fs\n", total);
	printf("    total number of events:              %llu\n",
		(unsigned long long) events);
	printf("\n");
	printf("Latency (ms):\n");
	printf("         min: %39.2f\n", lmin * 1000.0);
	printf("         avg: %39.2f\n", (lsum / (double) events) * 1000.0);
	printf("         max: %39.2f\n", lmax * 1000.0);
	if (percentile > 0)
		printf("        %3uth percentile: %27.2f\n", percentile, pct * 1000.0);
	else
		printf("         percentile stats:               disabled\n");
	printf("         sum: %39.2f\n", lsum * 1000.0);
	printf("\n");
	printf("Threads fairness:\n");
	printf("    events (avg/stddev):           %.4f/%3.2f\n",
		(double) events / threads, 0.0);
	printf("    execution time (avg/stddev):   %.4f/%3.2f\n",
		lsum / threads, 0.0);
	printf("\n");

	free(lat);
	return 0;
}
