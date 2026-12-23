"""TCP forwarding for the isolated API container. TLS terminates at the provider."""

import asyncio
from contextlib import suppress

from .oauth_providers import HOSTS

DESTINATIONS = {
    f"CONNECT {host}:443 HTTP/{version}".encode("ascii"): host
    for host in HOSTS
    for version in ("1.0", "1.1")
}


async def pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
    while chunk := await reader.read(16384):
        writer.write(chunk)
        await writer.drain()
    writer.write_eof()


async def accept(reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
    remote = None
    try:
        async with asyncio.timeout(12):
            header = await reader.readuntil(b"\r\n\r\n")
            name = DESTINATIONS.get(header.partition(b"\r\n")[0])
            if not name:
                writer.write(b"HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n")
                await writer.drain()
                return
            stream, remote = await asyncio.open_connection(name, 443)
            writer.write(b"HTTP/1.1 200 Connection Established\r\n\r\n")
            await writer.drain()
            async with asyncio.TaskGroup() as group:
                group.create_task(pipe(reader, remote))
                group.create_task(pipe(stream, writer))
    except* (OSError, asyncio.LimitOverrunError, asyncio.IncompleteReadError):
        pass
    finally:
        for connection in (remote, writer):
            if connection:
                connection.close()
                with suppress(OSError):
                    await connection.wait_closed()


async def main():
    server = await asyncio.start_server(accept, "0.0.0.0", 8443, limit=1024)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main())
