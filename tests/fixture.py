"""Loopback-only SSH/SFTP fixture. All keys, files and passwords are disposable."""
import asyncio
import json
import os
import secrets
import sys

import asyncssh

password = secrets.token_urlsafe()
user_key = asyncssh.generate_private_key("ssh-ed25519")
root = os.fsencode(os.path.abspath(sys.argv[1]))
extra_key = asyncssh.import_public_key(sys.stdin.readline().strip()) if '--protected' in sys.argv[2:] else None


class DemoServer(asyncssh.SSHServer):
    def server_requested(self, listen_host, listen_port):
        return '--forward' in sys.argv[2:] and listen_host == '127.0.0.1'

    def connection_requested(self, dest_host, dest_port, orig_host, orig_port):
        return '--forward' in sys.argv[2:] and dest_host == '127.0.0.1'

    def begin_auth(self, username):
        return True

    def password_auth_supported(self):
        return True

    def validate_password(self, username, secret):
        return username == 'tester' and secret == password

    def kbdint_auth_supported(self):
        return True

    def get_kbdint_challenge(self, username, lang, submethods):
        if username == 'multi-test':
            return ('Loopback', 'Two disposable answers', 'en-US',
                    [('Label', True), ('Test code', False)])
        if username != 'otp-test':
            return False
        return ('Loopback', 'Disposable challenge', 'en-US', [('Test code', False)])

    def validate_kbdint_response(self, username, responses):
        if username == 'multi-test':
            return responses == ['test', password]
        return username == 'otp-test' and responses == [password]

    def public_key_auth_supported(self):
        return True

    def validate_public_key(self, username, key):
        return username == 'tester' and key in (user_key.convert_to_public(), extra_key)


async def terminal(process):
    if process.command is not None:
        if '--many-ifaces' in sys.argv[2:] and 'ASTRA1' in process.command:
            process.stdout.write("ASTRA1\ncores 8\ncpupct 75\nmem 1048576 524288\n")
            process.stdout.write(''.join(f'netif en{i} 1234 5678\n' for i in range(1600)))
            process.stdout.write("net 100 200\nup 3600\nload 0.1 0.2 0.3\ndisk 300000 70000\nos macOS 15\nkernel 24\n")
            process.exit(0)
        elif "ASTRA1" in process.command:
            process.stdout.write("ASTRA1\ncpu 21 0 8 120 7 1 2 0\ncores 2\nmem 1048576 524288\n"
                                 "net 102400 453\nup 5960\nload 0.03 0.00 0.01\n"
                                 "disk 204800 102400\nos \"Linux Test\"\nkernel 6.9\n")
            process.exit(0)
        else:
            process.exit(127)
        return
    process.stdout.write("AstraShell SSH fixture\n$ ")
    while True:
        try:
            msg = await process.stdin.readline()
        except asyncssh.TerminalSizeChanged:
            continue
        if not msg or msg.strip() == 'exit':
            break
        if '--forward' in sys.argv[2:] and msg.strip() == 'fixture-drop':
            process.channel.get_connection().abort()
            return
        if '--burst' in sys.argv[2:] and msg.strip() == 'fixture-burst':
            # 500 bytes per line before PTY newline conversion, bounded memory.
            try:
                for start in range(0, 1000000, 128):
                    process.stdout.write(''.join(f'{i:07d} ' + 'x'*491 + '\n'
                                                 for i in range(start, min(start+128, 1000000))))
                    await process.stdout.drain()
                    await asyncio.sleep(0)
                    if process.stdin.at_eof():
                        return
                process.stdout.write('END_BURST_1000000\n$ ')
            except (BrokenPipeError, asyncssh.Error):
                return
            continue
        if msg.strip() == 'size':
            w, h = process.get_terminal_size()[:2]
            process.stdout.write(f"{w}x{h}\n$ ")
        else:
            process.stdout.write('received: ' + msg.strip() + '\n$ ')
    process.exit(0)


class SlowFiles(asyncssh.SFTPServer):
    """Make it possible to disconnect while a real, partially written file is present."""
    async def read(self, file_obj, offset, size):
        await asyncio.sleep(0.004)
        return super().read(file_obj, offset, size)

    async def write(self, file_obj, offset, data):
        await asyncio.sleep(0.004)
        return super().write(file_obj, offset, data)


async def main():
    host_key = asyncssh.generate_private_key('ssh-ed25519')
    files = SlowFiles if '--slow' in sys.argv[2:] else asyncssh.SFTPServer
    server = await asyncssh.create_server(
        DemoServer, '127.0.0.1', 0, server_host_keys=[host_key],
        process_factory=terminal, sftp_factory=lambda ch: files(ch, chroot=root))
    print(json.dumps(dict(port=server.get_port(), password=password,
                          fingerprint=host_key.get_fingerprint(),
                          key=user_key.export_private_key().decode())), flush=True)
    await asyncio.to_thread(sys.stdin.readline)
    server.close()
    await server.wait_closed()


asyncio.run(main())
