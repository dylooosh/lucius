import os,threading,time,unittest
from lucius_commands import command_lines

class CommandTest(unittest.TestCase):
    def test_remote_hangup_wakes_idle_ipc_without_another_command(self):
        reader,writer=os.pipe();ended=threading.Event()
        timer=threading.Timer(.05,ended.set);timer.start()
        try:
            started=time.monotonic()
            self.assertEqual(list(command_lines(reader,ended.is_set,poll_seconds=.01)),[])
            self.assertLess(time.monotonic()-started,.5)
        finally:
            os.close(reader);os.close(writer);timer.join()

    def test_split_utf8_and_multiple_commands_preserve_boundaries(self):
        reader,writer=os.pipe()
        try:
            data='{"text":"it’s Lucius"}\n{"action":"end"}\n'.encode()
            def send():
                boundary=data.index('’'.encode())+1
                os.write(writer,data[:boundary]);time.sleep(.02)
                os.write(writer,data[boundary:]);os.close(writer)
            thread=threading.Thread(target=send);thread.start()
            self.assertEqual(list(command_lines(reader,lambda:False)),['{"text":"it’s Lucius"}','{"action":"end"}'])
            thread.join()
        finally:os.close(reader)

    def test_oversize_and_buffered_commands_cannot_override_hangup(self):
        reader,writer=os.pipe();ended=threading.Event()
        try:
            os.write(writer,b'one\ntwo\n')
            lines=command_lines(reader,ended.is_set)
            self.assertEqual(next(lines),'one');ended.set()
            self.assertEqual(list(lines),[])
        finally:os.close(reader);os.close(writer)
        reader,writer=os.pipe()
        try:
            os.write(writer,b'oversized\n')
            with self.assertRaisesRegex(ValueError,'voice_command_too_large'):
                list(command_lines(reader,lambda:False,max_line_bytes=4))
        finally:os.close(reader);os.close(writer)

if __name__=='__main__':unittest.main()
