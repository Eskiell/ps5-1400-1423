#define _POSIX_C_SOURCE 200809L

#include <arpa/inet.h>
#include <errno.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <time.h>
#include <unistd.h>

#ifndef SENDER_PORT
#define SENDER_PORT 9021
#endif

#define WRITE_CHUNK_SIZE 0x10000U

extern const unsigned char pldmgr_payload[];
extern const unsigned char pldmgr_payload_end[];

static int connect_loader(void) {
    struct sockaddr_in address = {0};
#if defined(__FreeBSD__) || defined(__APPLE__)
    address.sin_len = sizeof(address);
#endif
    address.sin_family = AF_INET;
    address.sin_port = htons(SENDER_PORT);
    if (inet_pton(AF_INET, "127.0.0.1", &address.sin_addr) != 1) return -1;

    for (int attempt = 0; attempt < 40; attempt++) {
        int fd = socket(AF_INET, SOCK_STREAM, 0);
        if (fd < 0) break;
        if (!connect(fd, (struct sockaddr *)&address, sizeof(address))) {
            struct timeval timeout = {15, 0};
            if (setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &timeout, sizeof(timeout))) {
                close(fd);
                break;
            }
            return fd;
        }
        close(fd);
        if (attempt < 39) {
            struct timespec remaining = {0, 250000000};
            while (nanosleep(&remaining, &remaining) && errno == EINTR) {}
        }
    }
    fprintf(stderr, "Cannot connect to elfldr at 127.0.0.1:%d: %s\n", SENDER_PORT, strerror(errno));
    return -1;
}

static int send_payload(int fd, const unsigned char *payload, size_t size) {
    size_t offset = 0;
    while (offset < size) {
        size_t length = size - offset;
        if (length > WRITE_CHUNK_SIZE) length = WRITE_CHUNK_SIZE;
        ssize_t written = write(fd, payload + offset, length);
        if (written < 0 && errno == EINTR) continue;
        if (written <= 0) {
            if (!written) errno = EIO;
            fprintf(stderr, "TCP write failed after %zu bytes: %s\n", offset, strerror(errno));
            return -1;
        }
        offset += (size_t)written;
    }
    return 0;
}

int main(void) {
    size_t size = (size_t)((uintptr_t)pldmgr_payload_end - (uintptr_t)pldmgr_payload);
    if (size < 0x1000 || memcmp(pldmgr_payload, "\x7f" "ELF", 4)) {
        fprintf(stderr, "Embedded Payload Manager is not an ELF\n");
        return 1;
    }
    signal(SIGPIPE, SIG_IGN);
    setvbuf(stdout, NULL, _IONBF, 0);
    int fd = connect_loader();
    if (fd < 0) return 1;
    printf("Sending pldmgr.elf (%zu bytes) by TCP to 127.0.0.1:%d...\n", size, SENDER_PORT);
    int result = send_payload(fd, pldmgr_payload, size);
    close(fd);
    if (!result) printf("pldmgr.elf sent\n");
    return result ? 1 : 0;
}
