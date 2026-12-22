# 另一种语言独立写的洗牌和位置表，只用来给自测出答案
import hashlib, json
M = 0xffffffff
def imul(a, b): return (a * b) & M
def rng(seed):
    a = seed & M
    while True:
        a = (a + 0x6d2b79f5) & M
        z = imul(a ^ (a >> 15), a | 1)
        z ^= (z + imul(z ^ (z >> 7), z | 61)) & M
        yield ((z ^ (z >> 14)) & M) / 2**32
def shuffle(l, label):
    r = rng(int(hashlib.sha256(label.encode()).hexdigest()[:8], 16)); a = list(l)
    for i in range(len(a) - 1, 0, -1):
        j = int(next(r) * (i + 1)); a[i], a[j] = a[j], a[i]
    return a
out = {
 'main': shuffle(['1A']*3+['1B']*3+['2A']*3+['2B']*3, '19|once|main|K1-007'),
 'calibrate': shuffle(['N0A']*4+['N0B']*4+['PA']*2+['PB']*2, '19|once|calibrate|K1-007'),
 'seg2_12': shuffle(['A']*6+['B']*6, '19|once|seg2|K1-007'),
 'seg2_8': shuffle(['A']*4+['B']*4+['-']*4, '19|once|seg2|K1-007'),
 'pick27of30': sorted(shuffle(['K1-%03d'%i for i in range(1,31)], '19|pick|K1')[:27]),
 'pick2_21of24': sorted(shuffle(['K1-%03d'%i for i in range(1,25)], '19|pick2|K1')[:21]),
}
print(json.dumps(out))
