import asyncio
import os
import sys

import edge_tts


async def main():
    text = (
        "Hello, and welcome to our English learning program. "
        "Today we will read a short passage together. "
        "Learning a language takes patience, practice, and a little bit of courage."
    )
    out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "demo-aria.mp3")
    communicate = edge_tts.Communicate(text, "en-US-AriaNeural")
    await communicate.save(out)
    size = os.path.getsize(out)
    print("saved", out, size, "bytes")
    if size < 10000:
        sys.exit(1)


asyncio.run(main())
