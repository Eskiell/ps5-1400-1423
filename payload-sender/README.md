# Native Payload Manager sender

After the jailbreak, the browser performs a full navigation to
`send-pldmgr.html`. That new document waits one second after loading, then asks
the existing elfldr HTTP interface to start `pldmgr-sender.elf` in its own native
process. No JavaScript or native-call
objects from the jailbreak page are reused.

The sender contains the existing `pldmgr.elf` as an embedded read-only asset. It
connects to `127.0.0.1:9021` and writes the raw ELF bytes in blocks of at most
64 KiB, handling short writes and interrupted syscalls. Connection startup uses
the wobkot pattern: up to 40 attempts with 250 ms between attempts. The process
closes its socket and exits after transfer or error.

HTTP is used only to launch the sender. The Payload Manager itself is sent as
raw bytes over TCP. The browser never downloads either ELF into JavaScript.
The sender has no HTTP, DNS, TLS, kernel, or browser-exploit implementation.

## Build

Install the [ps5-payload-dev SDK](https://github.com/ps5-payload-dev/sdk), then:

```sh
make -C payload-sender
```

The output is `pldmgr-sender.elf` at the site root. **Rebuild the sender whenever
`pldmgr.elf` changes**, because it embeds those exact bytes. Both files are build
prerequisites; the original `pldmgr.elf` is not modified.

For a host build and local tests, without a PS5 or payload execution:

```sh
make -C payload-sender host
make -C payload-sender test
```

The tests use a host C compiler and Node.js. The website itself needs only
static hosting such as GitHub Pages, with the existing elfldr running on the
console. Actual PS5 process launch and payload execution remain unverified
until tested on hardware.
