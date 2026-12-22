PS5_PAYLOAD_SDK ?= /opt/ps5-payload-sdk
PS5_CC := $(PS5_PAYLOAD_SDK)/bin/prospero-clang
PS5_STRIP := $(PS5_PAYLOAD_SDK)/bin/prospero-strip
HOST_CC ?= cc
CFLAGS := -std=c11 -Os -Wall -Wextra -Werror
ELF := ../pldmgr-sender.elf

.PHONY: all host test clean
all: $(ELF)

$(ELF): main.c payload.S ../pldmgr.elf Makefile
	$(PS5_CC) $(CFLAGS) -ffunction-sections -fdata-sections -Wl,--gc-sections -o $@ main.c payload.S
	$(PS5_STRIP) $@
	chmod 644 $@

build:
	mkdir -p build

host: build/sender-host

build/sender-host: main.c payload.S ../pldmgr.elf Makefile | build
	$(HOST_CC) $(CFLAGS) -o $@ main.c payload.S

test:
	node --test tests/sender.test.cjs

clean:
	rm -rf build
	rm -f $(ELF)
