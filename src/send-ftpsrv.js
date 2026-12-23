(async function () {
  const response = await fetch('ftpsrv-ps5.elf');
  if (!response.ok) throw new Error(`HTTP ${response.status}: ftpsrv-ps5.elf`);
  const payload = new Uint8Array(await response.arrayBuffer());
  if (payload.length < 4 || payload[0] !== 0x7f || payload[1] !== 0x45 || payload[2] !== 0x4c || payload[3] !== 0x46) {
    throw new Error('ftpsrv-ps5.elf is not an ELF');
  }

  const mark = arena_mark();
  let fd = -1n;
  try {
    const address = malloc(16);
    write_buffer(address, new Uint8Array([16, AF_INET, 0x23, 0x3d, 127, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]));
    const enable = malloc(4);
    write32(enable, 1);
    const chunkSize = Math.min(0xc000, STAGE_SIZE - ((heap_top + 15) & ~15));
    if (chunkSize <= 0) throw new Error('No arena space for the FTP payload buffer');
    const data = malloc(chunkSize);

    for (let attempt = 0; attempt < 40; attempt++) {
      fd = native_syscall(SYSCALL.socket, [AF_INET, SOCK_STREAM, 0]);
      if (fd < 0n) throw new Error('Unable to create elfldr socket');
      if (native_syscall(SYSCALL.connect, [fd, address, 16]) === 0n) break;
      native_syscall(SYSCALL.close, [fd]);
      fd = -1n;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (fd < 0n) throw new Error('elfldr is not listening on port 9021');
    if (native_syscall(SYSCALL.setsockopt, [fd, SOL_SOCKET, SO_NOSIGPIPE, enable, 4]) < 0n) {
      throw new Error('Unable to set SO_NOSIGPIPE on elfldr socket');
    }

    logger.info('Sending ftpsrv-ps5.elf to elfldr on port 9021...');
    for (let offset = 0; offset < payload.length;) {
      const chunk = payload.subarray(offset, offset + chunkSize);
      write_buffer(data, chunk);
      let sent = 0;
      while (sent < chunk.length) {
        const written = Number(native_syscall(SYSCALL.write, [fd, data + sent, chunk.length - sent]));
        if (written <= 0 || written > chunk.length - sent) throw new Error(`FTP payload write failed (${written})`);
        sent += written;
      }
      offset += chunk.length;
    }
    logger.info('ftpsrv-ps5.elf sent');
  } finally {
    try {
      if (fd >= 0n) native_syscall(SYSCALL.close, [fd]);
    } finally {
      arena_release(mark);
    }
  }
})().catch((error) => logger.error(`FTP payload: ${(error && error.message) || error}`));
