// 两个公开的模型是不是同一个底子接着练的：各抽几小段权重，算相关。同一个底子的会非常高，各自从头练的接近 0。
// 用法：node check-weights.mjs > output.txt      要走代理就先设 NODE_USE_ENV_PROXY=1。只按需取几十万个数，不下载整包。
const HF = 'https://huggingface.co/'
const FAMILY = [
  { want: ['embed.weight', 'layers.20.ffn_norm.weight', 'layers.20.attn.q_norm.weight', 'layers.20.ffn.gate.weight', 'layers.39.attn_norm.weight'],
    repos: ['deepseek-ai/DeepSeek-V4.1-Flash', 'deepseek-ai/DeepSeek-V4.1-Flash-1017', 'deepseek-ai/DeepSeek-V4.1-Flash-1214'], pairs: [[1, 2], [0, 1], [0, 2]] },
  { want: ['model.embed_tokens.weight', 'model.layers.0.self_attn.o_proj.weight', 'model.layers.39.self_attn.q_a_proj.weight', 'model.layers.20.post_attention_layernorm.weight', 'model.norm.weight'],
    repos: ['zai-org/GLM-5', 'zai-org/GLM-5.1'], pairs: [[0, 1]] },
  { want: ['model.embed_tokens.weight', 'model.layers.20.post_attention_layernorm.weight', 'model.norm.weight'],
    repos: ['deepseek-ai/DeepSeek-V3-Base', 'deepseek-ai/DeepSeek-V3-0324', 'deepseek-ai/DeepSeek-R1-0528'], pairs: [[1, 2], [0, 1], [0, 2]] },
]
const BYTES = 400000, wait = (ms) => new Promise((r) => setTimeout(r, ms))
let busy = 0; const line = [] // 一次最多 4 个请求，免得代理断线
const slot = async () => { while (busy >= 4) await new Promise((r) => line.push(r)); busy++ }, free = () => { busy--; line.shift()?.() }
async function get(repo, file, range) {
  let last
  for (let n = 0; n < 5; n++) {
    await slot()
    try { const r = await fetch(`${HF}${repo}/resolve/main/${file}`, { headers: range ? { Range: `bytes=${range[0]}-${range[1]}` } : {}, signal: AbortSignal.timeout(90000) }); if (range ? r.status === 206 : r.ok) return Buffer.from(await r.arrayBuffer()); last = 'HTTP ' + r.status } catch (e) { last = e.cause?.code ?? e.message } finally { free() }
    await wait(1500 * (n + 1))
  }
  throw Error(`${repo} ${file} 取不到：${last}`)
}
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer), bf16 = (b) => { const x = new Float32Array(b.length >> 1); for (let i = 0; i < x.length; i++) { u32[0] = b.readUInt16LE(2 * i) << 16; x[i] = f32[0] } return x }
async function load(repo, want) {
  const map = JSON.parse((await get(repo, 'model.safetensors.index.json')).toString('utf8')).weight_map, heads = new Map(), v = {}
  await Promise.all(want.map(async (k) => {
    const file = map[k]; if (!file) return
    if (!heads.has(file)) heads.set(file, (async () => { const n = Number((await get(repo, file, [0, 7])).readBigUInt64LE(0)); return { n, h: JSON.parse((await get(repo, file, [8, 7 + n])).toString('utf8')) } })())
    const { n, h } = await heads.get(file), t = h[k]; if (t.dtype !== 'BF16') return
    const a = 8 + n + t.data_offsets[0]; v[k] = bf16(await get(repo, file, [a, a + Math.min(t.data_offsets[1] - t.data_offsets[0], BYTES) - 1]))
  }))
  return { names: Object.keys(map).sort().join('\n'), count: Object.keys(map).length, v }
}
function corr(a, b) { const n = a.length; let ma = 0, mb = 0; for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i] } ma /= n; mb /= n; let s = 0, x = 0, y = 0; for (let i = 0; i < n; i++) { s += (a[i] - ma) * (b[i] - mb); x += (a[i] - ma) ** 2; y += (b[i] - mb) ** 2 } return s / Math.sqrt(x * y) }
console.log(`取数时间 ${new Date().toISOString()}；每段最多取开头 ${BYTES / 2} 个数。「错开」是把其中一边错开三分之一再比，当对照。`)
const text = await Promise.all(FAMILY.map(async ({ want, repos, pairs }) => {
  const d = await Promise.all(repos.map((r) => load(r, want))), out = []
  for (const [i, j] of pairs) {
    out.push(`\n${repos[i]} 对 ${repos[j]}：各 ${d[i].count} 个张量，名单${d[i].names === d[j].names ? '完全相同' : '不同'}`)
    for (const k of want) { const x = d[i].v[k], y = d[j].v[k]; if (!x || !y) { out.push(`  ${k}：没比成`); continue } let same = 0; const z = new Float32Array(x.length), o = Math.floor(x.length / 3); for (let n = 0; n < x.length; n++) { same += x[n] === y[n]; z[n] = y[(n + o) % x.length] } out.push(`  ${k}：相关 ${corr(x, y).toFixed(4)}，没变的数 ${(100 * same / x.length).toFixed(1)}%；错开 ${corr(x, z).toFixed(4)}（${x.length} 个数）`) }
  }
  return out.join('\n')
}))
console.log(text.join('\n'))
