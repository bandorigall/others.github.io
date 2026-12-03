import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.0.2';
env.allowLocalModels = false;

let asr = null, mt = null, NAMES = [], PHRASES = {};
const norm = (s) => s.replace(/[、。，．！？!?…‥～〜・「」『』\s]/g, '');

async function load(asrModel) {
  const d = await fetch('dict.json').then(r => r.json());
  PHRASES = d.phrases;
  NAMES = Object.entries(d.names).filter(([k]) => k.length >= 2).sort((a, b) => b[0].length - a[0].length);
  const hasGPU = !!(self.navigator && navigator.gpu && await navigator.gpu.requestAdapter().catch(() => null));
  const prog = (p) => { if (p.status === 'progress') postMessage({ type: 'progress', file: p.file, pct: p.progress }); };
  postMessage({ type: 'status', text: `받아쓰기 모델 받는 중 (${hasGPU ? 'WebGPU' : 'CPU'})` });
  asr = await pipeline('automatic-speech-recognition', asrModel, hasGPU
    ? { device: 'webgpu', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' }, progress_callback: prog }
    : { dtype: 'q8', progress_callback: prog });
  postMessage({ type: 'status', text: '번역 모델 받는 중' });
  mt = await pipeline('translation', 'Xenova/nllb-200-distilled-600M', { dtype: 'q8', progress_callback: prog });
  postMessage({ type: 'ready', gpu: hasGPU });
}

self.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'load') {
    try { await load(m.asrModel); } catch (err) { postMessage({ type: 'error', text: String(err) }); }
    return;
  }
  if (m.type === 'chunk' && asr && mt) {
    try {
      const t0 = performance.now();
      const r = await asr(m.audio, { language: 'japanese', task: 'transcribe' });
      let ja = (r.text || '').trim();
      if (!ja || /^[\s。、！？…♪]*$/.test(ja)) { postMessage({ type: 'skip' }); return; }
      let ko = PHRASES[norm(ja)];
      if (!ko) {
        let src = ja;
        for (const [k, v] of NAMES) if (src.includes(k)) src = src.split(k).join(v);
        ko = (await mt(src, { src_lang: 'jpn_Jpan', tgt_lang: 'kor_Hang' }))[0].translation_text;
      }
      postMessage({ type: 'line', id: m.id, ja, ko, ms: Math.round(performance.now() - t0) });
    } catch (err) { postMessage({ type: 'error', text: String(err) }); }
  }
};
