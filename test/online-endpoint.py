# -*- coding: utf-8 -*-
"""直接调用 enlearn 后端函数，验证在线书库列表与下载（不占用端口）。"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import enlearn

t0 = time.time()
data = enlearn.online_list('new_yorker')
print('list OK:', len(data['issues']), 'issues,', round(time.time() - t0, 1), 's')
print('newest:', data['issues'][0])
print('oldest:', data['issues'][-1])
assert len(data['issues']) >= 40
assert data['issues'][0]['issue'] >= '2026.11.30'

# 路径校验
import re
cfg = enlearn.ONLINE_SOURCES['new_yorker']
good = data['issues'][0]['path']
assert re.match(cfg['file_re'], good), good
for bad in ['02_new_yorker/../../etc/passwd', '02_new_yorker/2026.12.07/evil.epub',
            '02_new_yorker/2026.12.07/new_yorker.2026.12.07.pdf', '']:
    assert not re.match(cfg['file_re'], bad), bad
print('path validation OK')

# 下载最新一期（同时预热磁盘缓存）
t0 = time.time()
dest_dir = os.path.join(enlearn.online_cache_dir(), 'new_yorker')
os.makedirs(dest_dir, exist_ok=True)
dest = os.path.join(dest_dir, data['issues'][0]['issue'] + '.epub')
if os.path.exists(dest) and os.path.getsize(dest) > 10000:
    print('cache hit:', dest)
else:
    enlearn.gh_download(cfg['repo'], good, dest)
size = os.path.getsize(dest)
print('download OK:', size, 'bytes,', round(time.time() - t0, 1), 's')
assert size > 1000000
with open(dest, 'rb') as f:
    head = f.read(4)
assert head[:2] == b'PK', head
print('ALL OK')
