/* sys/endian.h for DSIX.
 *
 * wasi-libc has <arpa/inet.h> for the byte order conversions but no BSD
 * <sys/endian.h>.  wasm is little-endian, so state that and forward the
 * conversions.
 */
#ifndef _DSIX_SYS_ENDIAN_H
#define _DSIX_SYS_ENDIAN_H

#include <stdint.h>
#include <arpa/inet.h>

#define _LITTLE_ENDIAN	1234
#define _BIG_ENDIAN	4321
#define _PDP_ENDIAN	3412
#define _BYTE_ORDER	_LITTLE_ENDIAN

#ifndef LITTLE_ENDIAN
#define LITTLE_ENDIAN	_LITTLE_ENDIAN
#endif
#ifndef BIG_ENDIAN
#define BIG_ENDIAN	_BIG_ENDIAN
#endif
#ifndef BYTE_ORDER
#define BYTE_ORDER	_BYTE_ORDER
#endif

#define htobe16(x)	htons(x)
#define htole16(x)	((uint16_t)(x))
#define be16toh(x)	ntohs(x)
#define le16toh(x)	((uint16_t)(x))
#define htobe32(x)	htonl(x)
#define htole32(x)	((uint32_t)(x))
#define be32toh(x)	ntohl(x)
#define le32toh(x)	((uint32_t)(x))
#define htobe64(x)	((uint64_t)htonl((uint32_t)((x) >> 32)) | \
			 ((uint64_t)(uint32_t)htonl((uint32_t)(x)) << 32))
#define be64toh(x)	htobe64(x)
#define htole64(x)	((uint64_t)(x))
#define le64toh(x)	((uint64_t)(x))

#endif /* _DSIX_SYS_ENDIAN_H */
