{
'use strict';
/* ================= utilidades ================= */
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const DEG = 180 / Math.PI;
const f1 = n => (Math.round(n * 10) / 10).toLocaleString('pt-BR', {minimumFractionDigits: 1, maximumFractionDigits: 1});
const f0 = n => Math.round(n).toLocaleString('pt-BR');
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const fmtDate = s => { if (!s) return ''; const [y, m, d] = s.slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
const app = $('#app'), layer = $('#layer');
function toast(msg, ms = 3200) { document.querySelectorAll('.toast').forEach(x => x.remove()); const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), ms); }
function confirmBox(msg, okTxt = 'Confirmar') {
  return new Promise(res => {
    layer.innerHTML = `<div class="modal"><div class="card"><p>${esc(msg)}</p><div class="row" style="justify-content:flex-end"><button class="btn" id="mNo">Cancelar</button><button class="btn pri" id="mOk">${esc(okTxt)}</button></div></div></div>`;
    $('#mNo').onclick = () => { layer.innerHTML = ''; res(false); };
    $('#mOk').onclick = () => { layer.innerHTML = ''; res(true); };
  });
}

/* ================= armazenamento (Supabase) ================= */
const SUPA_URL = 'https://ygxloiewamcxlsmicfjz.supabase.co';
const SUPA_KEY = 'sb_publishable_Q5mAzta1pErkP_F-4zRi2Q_xRPWybL7';
// endereço oficial do app: os links de troca de senha e de confirmação de e-mail sempre apontam para cá, nunca para o endereço de onde o pedido veio
const SITE_URL = 'https://artcoluna-star.github.io/posturelab-teste/';
const sb = supabase.createClient(SUPA_URL, SUPA_KEY, {auth: {persistSession: true, autoRefreshToken: true, detectSessionInUrl: true}});
const b64ToBlob = d => { const [h, b] = d.split(','); const bin = atob(b); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], {type: (h.match(/data:([^;]+)/) || [])[1] || 'image/jpeg'}); };
const blobToB64 = b => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsDataURL(b); });
const S = {
  mode: 'cloud', me: '', uid: '', cl: null, clin: {}, papel: '', equipe: {},
  async init() {
    const {data} = await sb.auth.getUser(); const u = data && data.user;
    this.me = (u && u.email || '').toLowerCase(); this.uid = u && u.id; this.equipe = {};
    const r = await sb.from('membros').select('clinica_id,papel,nome,email,user_id');
    const all = r.data || [], mine = all.filter(m => m.email.toLowerCase() === this.me);
    if (!mine.length) return false;
    const m = mine[0]; this.cl = m.clinica_id; this.papel = m.papel;
    if (!m.user_id) { try { await sb.from('membros').update({user_id: this.uid}).eq('clinica_id', this.cl).eq('email', m.email); } catch (e) {} }
    for (const x of all.filter(x => x.clinica_id === this.cl)) this.equipe[x.email.toLowerCase()] = x.nome || x.email;
    const c = this.ok(await sb.from('clinicas').select('id,dados').eq('id', this.cl).maybeSingle());
    this.clin = c ? c.dados || {} : {};
    return true;
  },
  ok(r) { if (r.error) throw r.error; return r.data; },
  path(k) { return this.cl + '/' + k + '.jpg'; },
  async get(k) {
    if (k.startsWith('img_')) {
      const r = await sb.storage.from('fotos').download(this.path(k));
      if (r.error) return null; return {t: 'img', d: await blobToB64(r.data)};
    }
    const d = this.ok(await sb.from('docs').select('data').eq('clinica_id', this.cl).eq('k', k).maybeSingle());
    return d ? d.data : null;
  },
  async set(k, v) {
    if (k.startsWith('img_')) { this.ok(await sb.storage.from('fotos').upload(this.path(k), b64ToBlob(v.d), {upsert: true, contentType: 'image/jpeg'})); return; }
    this.ok(await sb.from('docs').upsert({clinica_id: this.cl, k, t: v.t || '', lp: v.lp || v.pacId || (v.t === 'pac' ? v.id : null) || null, data: v, atualizado_em: new Date().toISOString(), atualizado_por: this.me}, {onConflict: 'clinica_id,k'}));
  },
  async del(k) {
    if (k.startsWith('img_')) { await sb.storage.from('fotos').remove([this.path(k)]); return; }
    this.ok(await sb.from('docs').delete().eq('clinica_id', this.cl).eq('k', k));
  },
  async logs(pacId) {
    // registro novo (tabela de auditoria no servidor, só aceita inclusão) + registros antigos guardados nos documentos
    const novo = await sb.from('auditoria').select('acao,por_email,em').eq('clinica_id', this.cl).eq('pac_id', pacId).order('em', {ascending: false}).limit(200);
    const antigo = this.ok(await sb.from('docs').select('data').eq('clinica_id', this.cl).eq('t', 'log').eq('lp', pacId)).map(r => r.data);
    return [...(novo.error ? [] : novo.data.map(r => ({acao: r.acao, por: r.por_email, em: r.em}))), ...antigo];
  },
  async list(t) {
    const out = []; let from = 0;
    for (;;) { const rows = this.ok(await sb.from('docs').select('data').eq('clinica_id', this.cl).eq('t', t).range(from, from + 999)); out.push(...rows.map(r => r.data)); if (rows.length < 1000) break; from += 1000; }
    return out;
  },
  async saveClin(d) { this.ok(await sb.from('clinicas').update({dados: d}).eq('id', this.cl)); this.clin = d; applyClin(); }
};

/* ================= login ================= */
function screenLogin(msg) {
  document.body.classList.add('nologin');
  app.innerHTML = `<section class="card login">${brandBlock()}
   <form id="lf" class="form" style="grid-template-columns:1fr">
    <label class="f">E-mail<input name="email" type="email" autocomplete="username" required></label>
    <label class="f">Senha<input name="senha" type="password" autocomplete="current-password" required></label>
    <button class="btn pri" type="submit">Entrar</button>
    <button class="btn" type="button" id="lReset">Esqueci minha senha</button>
    <p class="small muted" id="lMsg" style="margin:0;text-align:center">${esc(msg || 'Versão de teste. Entre com seu e-mail ou crie a conta da sua clínica.')}</p>
    <button class="btn gold" type="button" id="lNew">Criar conta da clínica (7 dias grátis)</button>
   </form></section>`;
  $('#lNew').onclick = () => screenSignup();
  $('#lf').onsubmit = async e => {
    e.preventDefault(); const fd = new FormData(e.target);
    $('#lMsg').textContent = 'Entrando…';
    const r = await sb.auth.signInWithPassword({email: String(fd.get('email')).trim(), password: String(fd.get('senha'))});
    if (r.error) { $('#lMsg').textContent = 'E-mail ou senha incorretos.'; return; }
    start();
  };
  $('#lReset').onclick = async () => {
    const em = $('#lf').email.value.trim(); if (!em) { $('#lMsg').textContent = 'Digite seu e-mail acima e clique de novo.'; return; }
    await sb.auth.resetPasswordForEmail(em, {redirectTo: SITE_URL});
    $('#lMsg').textContent = 'Se o e-mail estiver cadastrado, você vai receber um link para criar uma nova senha.';
  };
}
function screenNewPassword() {
  document.body.classList.add('nologin');
  app.innerHTML = `<section class="card login">${brandBlock()}
   <h2 style="text-align:center">Crie sua senha</h2>
   <form id="nf" class="form" style="grid-template-columns:1fr">
    <label class="f">Nova senha (mínimo 10 caracteres)<input name="s1" type="password" minlength="10" autocomplete="new-password" required></label>
    <label class="f">Repita a senha<input name="s2" type="password" minlength="10" autocomplete="new-password" required></label>
    <button class="btn pri" type="submit">Salvar senha</button>
    <p class="small muted" id="nMsg" style="margin:0;text-align:center"></p></form></section>`;
  $('#nf').onsubmit = async e => {
    e.preventDefault(); const fd = new FormData(e.target);
    if (fd.get('s1') !== fd.get('s2')) { $('#nMsg').textContent = 'As senhas não conferem.'; return; }
    const r = await sb.auth.updateUser({password: String(fd.get('s1'))});
    if (r.error) { $('#nMsg').textContent = 'Não foi possível salvar: ' + r.error.message; return; }
    // encerra a sessão em qualquer outro aparelho que estivesse conectado nesta conta
    try { await sb.auth.signOut({scope: 'others'}); } catch (er) { console.warn(er); }
    toast('Senha alterada. Por segurança, os outros aparelhos conectados nesta conta foram desconectados.');
    history.replaceState(null, '', location.pathname); start();
  };
}

/* ================= definição das vistas ================= */
const VIEWS = [
  {id: 'ant', name: 'Anterior', kind: 'front', hint: 'De frente para a câmera, braços relaxados, pés na largura do quadril.'},
  {id: 'post', name: 'Posterior', kind: 'back', hint: 'De costas para a câmera, mesma posição dos pés.'},
  {id: 'latD', name: 'Lateral direita', kind: 'lat', face: 1, hint: 'Lado direito voltado para a câmera, olhar no horizonte.'},
  {id: 'latE', name: 'Lateral esquerda', kind: 'lat', face: -1, hint: 'Lado esquerdo voltado para a câmera, olhar no horizonte.'}
];
const VBY = Object.fromEntries(VIEWS.map(v => [v.id, v]));
const PTS = {
  front: [['orD','Orelha D'],['orE','Orelha E'],['omD','Acrômio D'],['omE','Acrômio E'],['quD','EIAS D'],['quE','EIAS E'],['joD','Patela D'],['joE','Patela E'],['toD','Tornozelo D'],['toE','Tornozelo E']],
  back: [['orD','Orelha D'],['orE','Orelha E'],['omD','Acrômio D'],['omE','Acrômio E'],['quD','EIPS D'],['quE','EIPS E'],['joD','Fossa poplítea D'],['joE','Fossa poplítea E'],['toD','Tendão calcâneo D'],['toE','Tendão calcâneo E'],['caD','Calcâneo D'],['caE','Calcâneo E']],
  lat: [['or','Trago'],['c7','C7'],['om','Acrômio'],['qu','Trocânter maior'],['jo','Joelho'],['to','Maléolo lateral']]
};
const TEMPLATE = {
  front: {orD:[.46,.13],orE:[.54,.13],omD:[.40,.23],omE:[.60,.23],quD:[.44,.50],quE:[.56,.50],joD:[.45,.71],joE:[.55,.71],toD:[.45,.92],toE:[.55,.92]},
  back: {orD:[.54,.13],orE:[.46,.13],omD:[.60,.23],omE:[.40,.23],quD:[.55,.49],quE:[.45,.49],joD:[.55,.71],joE:[.45,.71],toD:[.55,.90],toE:[.45,.90],caD:[.55,.95],caE:[.45,.95]},
  lat: {or:[.50,.13],c7:[.46,.18],om:[.50,.23],qu:[.50,.50],jo:[.51,.71],to:[.49,.92]}
};
const SEVTXT = ['Normal', 'Leve', 'Moderado', 'Acentuado'];
const REG = {cab: 'Cabeça e cervical', tro: 'Ombros e tronco', pel: 'Pelve', mmi: 'Membros inferiores'};

/* ================= detecção automática (MediaPipe Pose) ================= */
let poseP = null;
function getPose() {
  if (poseP) return poseP;
  poseP = (async () => {
    if (typeof Pose === 'undefined') throw new Error('motor de IA não carregou');
    const p = new Pose({locateFile: f => 'https://cdn.jsdelivr.net/npm/@mediapipe/pose@0.5.1675469404/' + f});
    p.setOptions({modelComplexity: 1, smoothLandmarks: false, enableSegmentation: false, minDetectionConfidence: 0.4, minTrackingConfidence: 0.4});
    await Promise.race([p.initialize(), new Promise((_, ko) => setTimeout(() => ko(new Error('tempo esgotado ao iniciar a IA')), 60000))]);
    return p;
  })();
  poseP.catch(() => { poseP = null; });
  return poseP;
}
async function detect(canvas) {
  const p = await getPose();
  return new Promise((ok, ko) => {
    const t = setTimeout(() => ko(new Error('tempo esgotado')), 45000);
    p.onResults(r => { clearTimeout(t); ok(r.poseLandmarks || null); });
    try { p.reset && p.reset(); } catch (e) {}
    p.send({image: canvas}).catch(e => { clearTimeout(t); ko(e); });
  });
}
function fromLandmarks(view, lm, W, H) {
  const P = i => ({x: lm[i].x, y: lm[i].y, v: lm[i].visibility ?? 1});
  const pts = {};
  if (view.kind !== 'lat') {
    const pairs = [['or',7,8],['om',11,12],['qu',23,24],['jo',25,26],['to',27,28]];
    if (view.kind === 'back') pairs.push(['ca',29,30]);
    for (const [k, a, b] of pairs) {
      let [l, r] = [P(a), P(b)].sort((m, n) => m.x - n.x);
      if (view.kind === 'back') [l, r] = [r, l];
      pts[k + 'D'] = {x: l.x, y: l.y}; pts[k + 'E'] = {x: r.x, y: r.y};
    }
    if (view.kind === 'back') { // tendão calcâneo acima do calcâneo
      const hpx = Math.abs((pts.toD.y + pts.toE.y) / 2 - (pts.orD.y + pts.orE.y) / 2) * H / 0.897;
      for (const s of ['D', 'E']) { pts['to' + s].y = Math.min(pts['to' + s].y, pts['ca' + s].y) - 0.03 * hpx / H; pts['to' + s].x = (pts['to' + s].x + pts['ca' + s].x) / 2; }
    }
    return {pts, face: 0};
  }
  const L = [7,11,23,25,27], R = [8,12,24,26,28];
  const vis = a => a.reduce((s, i) => s + (lm[i].visibility ?? 0), 0);
  const side = vis(L) >= vis(R) ? L : R;
  const [ear, sh, hip, kn, an] = side.map(P);
  const nose = P(0);
  let face = Math.sign(nose.x - ear.x) || view.face;
  const hpx = Math.abs(an.y - ear.y) * H / 0.897;
  pts.or = {x: ear.x, y: ear.y}; pts.om = {x: sh.x, y: sh.y}; pts.qu = {x: hip.x, y: hip.y}; pts.jo = {x: kn.x, y: kn.y}; pts.to = {x: an.x, y: an.y};
  pts.c7 = {x: sh.x - face * 0.03 * hpx / W, y: sh.y - 0.035 * hpx / H};
  return {pts, face};
}
function templatePts(view) {
  const t = TEMPLATE[view.kind], pts = {};
  for (const k in t) { let [x, y] = t[k]; if (view.kind === 'lat' && view.face < 0) x = 1 - x; pts[k] = {x, y}; }
  return pts;
}

/* ================= cálculos ================= */
const sev = (v, a, b, c) => v < a ? 0 : v < b ? 1 : v < c ? 2 : 3;
const sevInv = (v, a, b, c) => v >= a ? 0 : v >= b ? 1 : v >= c ? 2 : 3;
const HANS = [[0,1],[15,2.45],[30,3.64],[45,4.45],[60,5.45]];
function hansFactor(a) {
  a = Math.max(0, Math.min(60, a));
  for (let i = 1; i < HANS.length; i++) if (a <= HANS[i][0]) { const [x0, y0] = HANS[i-1], [x1, y1] = HANS[i]; return y0 + (y1 - y0) * (a - x0) / (x1 - x0); }
  return 5.45;
}
const headMass = pac => { const w = +pac.peso; return w > 20 ? Math.max(3.5, Math.min(6.5, w * 0.069)) : 5; };
const NEUTRAL_CVA = 55;
function compute(viewId, vd, pac) {
  const view = VBY[viewId], W = vd.w, H = vd.h, p = {};
  for (const k in vd.pts) p[k] = {x: vd.pts[k].x * W, y: vd.pts[k].y * H};
  const alt = +pac.altura > 80 ? +pac.altura : 165;
  const M = [];
  const add = (id, reg, w, label, val, unit, txt, s) => M.push({id, reg, w, label, val, unit, txt, s});
  const mid = (a, b) => ({x: (a.x + b.x) / 2, y: (a.y + b.y) / 2});
  if (view.kind !== 'lat') {
    const post = view.kind === 'back';
    const ear = mid(p.orD, p.orE), ank = mid(p.toD, p.toE), sh = mid(p.omD, p.omE), hip = mid(p.quD, p.quE);
    const hpx = Math.max(10, ank.y - ear.y), cm = alt * 0.897 / hpx;
    const tilt = (a, b) => Math.abs(Math.atan2(b.y - a.y, b.x - a.x) * DEG) > 90 ? 180 - Math.abs(Math.atan2(b.y - a.y, b.x - a.x) * DEG) : Math.abs(Math.atan2(b.y - a.y, b.x - a.x) * DEG);
    const lower = (a, b) => a.y > b.y ? 'direita' : 'esquerda';
    // imagem: anterior, lado D do paciente à esquerda da foto; posterior, à direita
    const latDir = dx => { const toImgLeft = dx < 0; const right = post ? !toImgLeft : toImgLeft; return right ? 'direita' : 'esquerda'; };
    let a = tilt(p.orD, p.orE); add('cabIncl', 'cab', 2, 'Inclinação lateral da cabeça', a, '°', a < 0.5 ? 'Nivelada' : 'Mais baixa à ' + lower(p.orD, p.orE), sev(a, 2, 4, 7));
    let d = (ear.x - ank.x) * cm; add('cabDesv', 'cab', 1.5, 'Desvio lateral da cabeça', Math.abs(d), 'cm', Math.abs(d) < 0.3 ? 'Centralizada' : 'Deslocada para a ' + latDir(ear.x - ank.x), sev(Math.abs(d), 1.5, 3, 5));
    a = tilt(p.omD, p.omE); let dc = Math.abs(p.omD.y - p.omE.y) * cm;
    add('omIncl', 'tro', 2, 'Desnível dos ombros', a, '°', a < 0.5 ? 'Nivelados' : `Mais baixo à ${lower(p.omD, p.omE)} (${f1(dc)} cm)`, sev(a, 1.5, 3, 5));
    d = (sh.x - ank.x) * cm; add('troDesv', 'tro', 1.5, 'Desvio lateral do tronco', Math.abs(d), 'cm', Math.abs(d) < 0.3 ? 'Centralizado' : 'Deslocado para a ' + latDir(sh.x - ank.x), sev(Math.abs(d), 1.5, 3, 5));
    a = tilt(p.quD, p.quE); dc = Math.abs(p.quD.y - p.quE.y) * cm;
    add('pelIncl', 'pel', 2.5, 'Desnível pélvico', a, '°', a < 0.5 ? 'Nivelada' : `Mais baixa à ${lower(p.quD, p.quE)} (${f1(dc)} cm)`, sev(a, 1.5, 3, 5));
    d = (hip.x - ank.x) * cm; add('pelDesv', 'pel', 1, 'Desvio lateral da pelve', Math.abs(d), 'cm', Math.abs(d) < 0.3 ? 'Centralizada' : 'Deslocada para a ' + latDir(hip.x - ank.x), sev(Math.abs(d), 1.5, 3, 5));
    dc = Math.abs(p.joD.y - p.joE.y) * cm;
    add('joNiv', 'mmi', 1, 'Desnível dos joelhos', dc, 'cm', dc < 0.3 ? 'Nivelados' : 'Mais baixo à ' + lower(p.joD, p.joE), sev(dc, 1, 2, 3));
    for (const s of ['D', 'E']) {
      const hp = p['qu' + s], kn = p['jo' + s], an = p['to' + s];
      const ang = angleAt(hp, kn, an), dev = 180 - ang;
      const xl = hp.x + (an.x - hp.x) * (kn.y - hp.y) / ((an.y - hp.y) || 1);
      const medial = Math.abs(kn.x - hip.x) < Math.abs(xl - hip.x);
      add('jo' + s, 'mmi', 1, `Alinhamento do joelho ${s} (frontal)`, dev, '°', dev < 2 ? 'Alinhado' : medial ? 'Tendência a valgo' : 'Tendência a varo', sev(dev, 5, 10, 15));
    }
    if (post && p.caD) {
      for (const s of ['D', 'E']) {
        const t = p['to' + s], c = p['ca' + s];
        const ang = Math.abs(Math.atan2(c.x - t.x, c.y - t.y) * DEG);
        const lat = Math.abs(c.x - ank.x) > Math.abs(t.x - ank.x);
        add('ca' + s, 'mmi', 1, `Retropé ${s} (calcâneo)`, ang, '°', ang < 2 ? 'Neutro' : lat ? 'Tendência a valgo' : 'Tendência a varo', sev(ang, 5, 8, 12));
      }
    }
    return {M, cm};
  }
  // lateral
  const face = vd.face || view.face, fw = dx => dx * face;
  const hpx = Math.max(10, p.to.y - p.or.y), cm = alt * 0.897 / hpx;
  const cva = Math.atan2(p.c7.y - p.or.y, fw(p.or.x - p.c7.x)) * DEG;
  const fhp = fw(p.or.x - p.om.x) * cm;
  const mass = headMass(pac), flex = Math.max(0, NEUTRAL_CVA - cva), fac = hansFactor(flex), kg = mass * fac;
  const kap = mass + Math.max(0, fhp / 2.54) * 4.54;
  const torque = mass * 9.81 * Math.max(0, fw(p.or.x - p.c7.x)) * cm / 100;
  add('cva', 'cab', 3, 'Ângulo craniovertebral (CVA)', cva, '°', cva >= 50 ? 'Dentro do esperado (≥ 50°)' : 'Anteriorização da cabeça', sevInv(cva, 50, 45, 40));
  add('fhp', 'cab', 2, 'Anteriorização da cabeça (trago × acrômio)', fhp, 'cm', fhp < 0 ? 'Cabeça posterior ao ombro' : fhp < 3 ? 'Dentro do esperado' : 'Cabeça à frente do ombro', sev(Math.abs(fhp), 3, 5, 8));
  add('peso', 'cab', 0, 'Peso efetivo da cabeça', kg, 'kg', `${f1(fac)}× o peso da cabeça (${f1(mass)} kg)`, sev(flex, 5, 12, 20));
  const shF = fw(p.om.x - p.qu.x) * cm;
  add('omAnt', 'tro', 1.5, 'Ombro em relação ao quadril', Math.abs(shF), 'cm', Math.abs(shF) < 1 ? 'Alinhado' : shF > 0 ? 'Ombro anteriorizado (protrusão)' : 'Ombro posteriorizado', sev(Math.abs(shF), 3, 5, 8));
  const trunk = Math.atan2(fw(p.om.x - p.qu.x), p.qu.y - p.om.y) * DEG;
  add('troIncl', 'tro', 1.5, 'Inclinação do tronco', Math.abs(trunk), '°', Math.abs(trunk) < 1 ? 'Vertical' : trunk > 0 ? 'Inclinado para frente' : 'Inclinado para trás', sev(Math.abs(trunk), 3, 6, 10));
  const ref = p.to.x + face * 0.025 * alt / cm;
  const pelOff = fw(p.qu.x - ref) * cm;
  add('pelPrumo', 'pel', 1.5, 'Pelve em relação à linha de prumo', Math.abs(pelOff), 'cm', Math.abs(pelOff) < 1 ? 'Sobre a linha' : pelOff > 0 ? 'Pelve anteriorizada' : 'Pelve posteriorizada', sev(Math.abs(pelOff), 3, 5, 8));
  const ang = angleAt(p.qu, p.jo, p.to), kdev = 180 - ang;
  const xl = p.qu.x + (p.to.x - p.qu.x) * (p.jo.y - p.qu.y) / ((p.to.y - p.qu.y) || 1);
  const kf = fw(p.jo.x - xl) >= 0;
  add('joSag', 'mmi', 1, 'Joelho (sagital)', kdev, '°', kdev < 2 ? 'Neutro' : kf ? 'Semiflexão' : 'Hiperextensão (recurvato)', sev(kdev, 4, 8, 12));
  const earOff = fw(p.or.x - ref) * cm;
  return {M, cm, extra: {cva, fhp, kg, fac, mass, kap, torque, flex, earOff, ref, face}};
}
function angleAt(a, b, c) {
  const v1 = [a.x - b.x, a.y - b.y], v2 = [c.x - b.x, c.y - b.y];
  const d = (v1[0]*v2[0] + v1[1]*v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2) || 1);
  return Math.acos(Math.max(-1, Math.min(1, d))) * DEG;
}
function summarize(ev, pac) {
  const res = {}, all = [];
  for (const v of VIEWS) { const vd = ev.views[v.id]; if (vd && vd.pts) { res[v.id] = compute(v.id, vd, pac); all.push(...res[v.id].M); } }
  const regs = {};
  for (const r in REG) {
    const ms = all.filter(m => m.reg === r && m.w > 0);
    const tw = ms.reduce((s, m) => s + m.w, 0);
    const ded = ms.reduce((s, m) => s + m.w * [0, .35, .7, 1][m.s], 0);
    regs[r] = tw ? Math.round(100 - 100 * ded / tw) : null;
  }
  const rv = Object.values(regs).filter(v => v != null);
  const score = rv.length ? Math.round(rv.reduce((a, b) => a + b, 0) / rv.length) : null;
  const lats = ['latD', 'latE'].filter(k => res[k]).map(k => res[k].extra);
  const headKg = lats.length ? lats.reduce((s, e) => s + e.kg, 0) / lats.length : null;
  const cva = lats.length ? lats.reduce((s, e) => s + e.cva, 0) / lats.length : null;
  return {res, regs, score, headKg, cva, n: Object.keys(res).length};
}
const scoreClass = s => s == null ? ['Sem dados', 'var(--mute)'] : s >= 85 ? ['Postura boa', 'var(--ok)'] : s >= 70 ? ['Atenção', 'var(--amb)'] : s >= 50 ? ['Alterada', 'var(--org)'] : ['Muito alterada', 'var(--red)'];

/* ================= desenho ================= */
const COL = {blue: '#39D9F2', red: '#ff4d6d', amb: '#5b8cff', org: '#2864E8', ok: '#B8E34B', white: '#ffffff', turq: '#21B6A8'};
const SEVC = [COL.ok, COL.amb, COL.org, COL.red];
function drawOverlay(ctx, viewId, vd, pac, k, opts = {}) {
  const view = VBY[viewId], W = vd.w, H = vd.h, p = {};
  for (const key in vd.pts) p[key] = {x: vd.pts[key].x * W, y: vd.pts[key].y * H};
  const r = compute(viewId, vd, pac), sv = Object.fromEntries(r.M.map(m => [m.id, m.s]));
  const line = (a, b, c, w = 2, dash) => { ctx.save(); ctx.strokeStyle = c; ctx.lineWidth = w * k; if (dash) ctx.setLineDash(dash.map(x => x * k)); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.restore(); };
  const label = (txt, x, y, c) => { ctx.save(); ctx.font = `600 ${13 * k}px Montserrat,system-ui,sans-serif`; const w = ctx.measureText(txt).width + 10 * k; x = Math.max(2 * k, Math.min(W - w - 2 * k, x)); ctx.fillStyle = 'rgba(8,30,40,.86)'; ctx.fillRect(x, y - 13 * k, w, 19 * k); ctx.fillStyle = c; ctx.fillText(txt, x + 5 * k, y + 1 * k); ctx.restore(); };
  if (opts.grid) {
    ctx.save(); ctx.strokeStyle = 'rgba(57,217,242,.22)'; ctx.lineWidth = 1 * k; const step = Math.max(W, H) / 24;
    for (let x = step; x < W; x += step) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = step; y < H; y += step) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    ctx.restore();
  }
  if (view.kind !== 'lat') {
    const mid = (a, b) => ({x: (a.x + b.x) / 2, y: (a.y + b.y) / 2});
    const ank = mid(p.toD, p.toE);
    line({x: ank.x, y: 0}, {x: ank.x, y: H}, COL.blue, 2, [8, 6]);
    const prs = [['or', 'cabIncl'], ['om', 'omIncl'], ['qu', 'pelIncl'], ['jo', 'joNiv'], ['to', null]];
    if (p.caD) prs.push(['ca', null]);
    for (const [pr, id] of prs) {
      const a = p[pr + 'D'], b = p[pr + 'E'], c = id ? SEVC[sv[id]] : COL.white;
      line(a, b, c, 3);
      const m = mid(a, b); ctx.save(); ctx.fillStyle = COL.turq; ctx.beginPath(); ctx.arc(m.x, m.y, 4 * k, 0, 7); ctx.fill(); ctx.restore();
    }
    for (const s of ['D', 'E']) { line(p['qu' + s], p['jo' + s], SEVC[sv['jo' + s]], 2); line(p['jo' + s], p['to' + s], SEVC[sv['jo' + s]], 2); if (p.caD) line(p['to' + s], p['ca' + s], SEVC[sv['ca' + s]], 2); }
    const ear = mid(p.orD, p.orE), sh = mid(p.omD, p.omE), hip = mid(p.quD, p.quE);
    line(ear, sh, 'rgba(255,255,255,.6)', 1.5); line(sh, hip, 'rgba(255,255,255,.6)', 1.5); line(hip, ank, 'rgba(255,255,255,.6)', 1.5);
    if (opts.labels) {
      const get = id => r.M.find(m => m.id === id);
      const lp = (id, pt) => { const m = get(id); if (m) label(`${f1(m.val)}${m.unit}`, Math.max(p[pt + 'D'].x, p[pt + 'E'].x) + 12 * k, (p[pt + 'D'].y + p[pt + 'E'].y) / 2 + 4 * k, SEVC[m.s]); };
      lp('cabIncl', 'or'); lp('omIncl', 'om'); lp('pelIncl', 'qu'); lp('joNiv', 'jo');
    }
  } else {
    const e = r.extra;
    line({x: e.ref, y: 0}, {x: e.ref, y: H}, COL.blue, 2, [8, 6]);
    const chain = ['or', 'om', 'qu', 'jo', 'to'];
    for (let i = 0; i < chain.length - 1; i++) line(p[chain[i]], p[chain[i + 1]], 'rgba(255,255,255,.75)', 2);
    const cc = SEVC[sv.cva];
    line({x: p.c7.x - e.face * 20 * k, y: p.c7.y}, {x: p.c7.x + e.face * Math.max(90 * k, Math.abs(p.or.x - p.c7.x) * 1.3), y: p.c7.y}, cc, 2, [5, 4]);
    line(p.c7, p.or, cc, 3);
    ctx.save(); ctx.strokeStyle = cc; ctx.lineWidth = 2 * k; ctx.beginPath();
    const a0 = e.face > 0 ? 0 : Math.PI, a1 = Math.atan2(p.or.y - p.c7.y, p.or.x - p.c7.x);
    let df = a1 - a0; while (df > Math.PI) df -= 2 * Math.PI; while (df <= -Math.PI) df += 2 * Math.PI;
    ctx.arc(p.c7.x, p.c7.y, 34 * k, a0, a1, df < 0);
    ctx.stroke(); ctx.restore();
    for (const key of chain) { const off = (p[key].x - e.ref); if (Math.abs(off) > 2 * k) line({x: e.ref, y: p[key].y}, p[key], 'rgba(57,217,242,.7)', 1.5); }
    if (opts.labels) {
      label(`CVA ${f1(e.cva)}°`, e.face > 0 ? p.c7.x - 100 * k : p.c7.x + 14 * k, p.c7.y + 26 * k, cc);
      label(`${f1(e.kg)} kg`, e.face > 0 ? p.or.x + 18 * k : p.or.x - 80 * k, p.or.y - 16 * k, SEVC[sv.peso]);
    }
  }
  const defs = PTS[view.kind === 'front' ? 'front' : view.kind === 'back' ? 'back' : 'lat'];
  for (const [key] of defs) {
    const q = p[key]; if (!q) continue; const act = opts.sel === key;
    ctx.save(); ctx.fillStyle = act ? COL.ok : COL.turq; ctx.strokeStyle = act ? '#123B4A' : '#ffffff'; ctx.lineWidth = 2.5 * k;
    ctx.beginPath(); ctx.arc(q.x, q.y, (act ? 8 : 6) * k, 0, 7); ctx.fill(); ctx.stroke(); ctx.restore();
  }
}
async function renderAnnotated(viewId, vd, pac, maxW = 720, anon = false) {
  const img = await loadImg(vd.img);
  const s = Math.min(1, maxW / vd.w), c = document.createElement('canvas');
  c.width = Math.round(vd.w * s); c.height = Math.round(vd.h * s);
  const ctx = c.getContext('2d'); ctx.scale(s, s); ctx.drawImage(img, 0, 0, vd.w, vd.h);
  if (anon) { const sc = document.createElement('canvas'); sc.width = vd.w; sc.height = vd.h; sc.getContext('2d').drawImage(img, 0, 0, vd.w, vd.h); anonymize(ctx, sc, viewId, vd); }
  drawOverlay(ctx, viewId, vd, pac, 1 / s, {labels: true});
  return c.toDataURL('image/jpeg', 0.86);
}
const loadImg = src => new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error('imagem inválida')); i.src = src; });
async function fileToCanvas(file, max = 1400) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImg(url);
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally { URL.revokeObjectURL(url); }
}
async function compress(dataUrl, limit = 140000) {
  const img = await loadImg(dataUrl);
  let max = 900, q = 0.72, out = dataUrl;
  for (let i = 0; i < 8; i++) {
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    out = c.toDataURL('image/jpeg', q);
    if (out.length < limit) return out;
    max *= 0.85; q = Math.max(0.45, q - 0.07);
  }
  return out;
}

/* ================= LGPD ================= */
let CLINICA = {razao: '', cnpj: '', end: '', fone: '', site: '', nome: ''};
const TERMO_VERSAO = '1.0';
let CFG = {enc: '', encContato: '', politica: ''};
async function loadCfg() { try { const c = await S.get('cfg_lgpd'); if (c) CFG = {...CFG, ...c}; } catch (e) {} }
const contatoTitular = () => CFG.encContato || `WhatsApp ${CLINICA.fone} ou na recepção da clínica`;
function termSections() {
  return [
    ['Controladora dos dados', `${CLINICA.razao}, CNPJ ${CLINICA.cnpj}, ${CLINICA.end}.${CFG.enc ? ` Encarregado pelo tratamento de dados (DPO): ${CFG.enc}.` : ''}`],
    ['1. Dados tratados', 'Nome, data de nascimento, sexo, altura, peso, queixa principal, fotografias corporais (vistas anterior, posterior e laterais), medidas e ângulos posturais calculados, observações do profissional e o relatório gerado.'],
    ['2. Finalidade', 'Realizar a avaliação postural, planejar e acompanhar o tratamento, comparar a evolução entre avaliações e emitir relatório ao paciente. Os dados de saúde e as imagens são dados pessoais sensíveis e são tratados com o consentimento específico do titular (art. 11, I, da Lei 13.709/2018) e para a tutela da saúde (art. 11, II, f).'],
    ['3. Quem tem acesso', 'Somente os profissionais e a equipe autorizada da clínica, mediante login individual. Os dados não são vendidos nem compartilhados com terceiros, salvo por obrigação legal ou com nova autorização do titular.'],
    ['4. Armazenamento e segurança', 'Os dados ficam em ambiente digital com acesso restrito e registro de quem acessou, alterou ou exportou cada cadastro. As fotos são guardadas em resolução reduzida e os relatórios podem ocultar o rosto do paciente.'],
    ['5. Prazo de guarda', 'Pelo tempo necessário ao acompanhamento do tratamento e ao cumprimento de obrigações legais e regulatórias. Após esse prazo, ou a pedido do titular quando permitido por lei, os dados são eliminados.'],
    ['6. Direitos do titular (art. 18)', `Confirmar a existência do tratamento, acessar, corrigir, solicitar cópia (portabilidade), pedir a eliminação, saber com quem os dados foram compartilhados e revogar este consentimento a qualquer momento, sem prejuízo do que já foi realizado. Solicitações: ${contatoTitular()}.`],
    ['7. Uso de imagem para divulgação', 'As imagens só serão usadas em materiais educativos ou de divulgação se o titular autorizar separadamente, e sempre sem identificação.'],
    ['8. Pacientes menores de 18 anos', 'Quando o paciente for menor de 18 anos, o consentimento é dado por um dos pais ou pelo responsável legal, que exerce os direitos do titular em nome dele.'],
    ['Declaração', 'Declaro que li este termo, tive a oportunidade de esclarecer minhas dúvidas e manifesto meu consentimento livre, informado e inequívoco para o tratamento dos meus dados pessoais e imagens nas finalidades acima.']
  ];
}
const idadeDe = nasc => { if (!nasc || !/^\d{4}-\d{2}-\d{2}$/.test(nasc)) return null; const [y, m, d] = nasc.split('-').map(Number), n = new Date(); let a = n.getFullYear() - y; if (n.getMonth() + 1 < m || (n.getMonth() + 1 === m && n.getDate() < d)) a--; return a; };
const ehMenor = p => { const a = idadeDe(p && p.nasc); return a != null && a < 18; };
const consentValid = p => !!(p && p.lgpd && p.lgpd.aceito && !p.lgpd.revogado && (!ehMenor(p) || (p.resp && p.resp.nome && p.lgpd.resp)));
async function log(acao, pacId) {
  // grava na auditoria do servidor (data, hora e usuário definidos pelo banco); se a tabela ainda não existir, usa o registro antigo
  try { const r = await sb.from('auditoria').insert({clinica_id: S.cl, pac_id: pacId || null, acao}); if (!r.error) return; } catch (e) {}
  try { await S.set('log_' + uid(), {t: 'log', lp: pacId || '', acao, por: S.me || '', em: new Date().toISOString()}); } catch (e) {}
}
async function names(ids) {
  const out = {};
  for (const id of ids) out[id] = S.equipe[id] || id;
  return out;
}
const fmtDT = iso => { const d = new Date(iso); return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', {hour: '2-digit', minute: '2-digit'}); };
function termModal() {
  layer.innerHTML = `<div class="modal"><div class="card" style="max-width:640px;max-height:86vh;overflow:auto"><h2>Termo de consentimento LGPD</h2><p class="small muted">Versão ${TERMO_VERSAO}</p>
   ${termSections().map(([h, t]) => `<h3 style="margin-top:12px">${esc(h)}</h3><p class="small" style="margin:0">${esc(t)}</p>`).join('')}
   ${CFG.politica && /^https:\/\//.test(CFG.politica) ? `<p class="small">Política de privacidade completa: <a href="${esc(CFG.politica)}" target="_blank" rel="noopener">${esc(CFG.politica)}</a></p>` : ''}
   <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn pri" id="mClose">Fechar</button></div></div></div>`;
  $('#mClose').onclick = () => { layer.innerHTML = ''; };
}
function saveFile(name, blob) {
  // celular e app na tela de início não baixam arquivos gerados depois de uma espera: mostra uma janela com botões de toque novo
  return new Promise(res => {
    const url = URL.createObjectURL(blob), type = blob.type || (name.endsWith('.pdf') ? 'application/pdf' : name.endsWith('.zip') ? 'application/zip' : 'application/octet-stream');
    let file = null; try { file = new File([blob], name, {type}); } catch (e) {}
    const canShare = !!(file && navigator.canShare && navigator.canShare({files: [file]}));
    const isPdf = type === 'application/pdf';
    layer.innerHTML = `<div class="modal"><div class="card"><h3 style="margin-top:0">Arquivo pronto</h3><p class="small muted" style="margin-top:0">${esc(name)} · ${(blob.size / 1048576).toFixed(1)} MB</p>
      <div class="list">${canShare ? '<button class="btn pri" id="fShare">Compartilhar ou salvar (WhatsApp, Arquivos, Drive)</button>' : ''}
      ${isPdf ? '<button class="btn' + (canShare ? '' : ' pri') + '" id="fOpen">Abrir o PDF</button>' : ''}
      <button class="btn" id="fDown">Baixar no aparelho</button><button class="btn" id="fClose">Fechar</button></div>
      <p class="small muted" style="margin-bottom:0">No iPhone, use "Compartilhar ou salvar" e escolha "Salvar em Arquivos" ou o WhatsApp.</p></div></div>`;
    const done = ok => { layer.innerHTML = ''; setTimeout(() => URL.revokeObjectURL(url), 60000); res(ok); };
    if ($('#fShare')) $('#fShare').onclick = async () => { try { await navigator.share({files: [file], title: name}); done(true); } catch (e) { if (e && e.name !== 'AbortError') toast('Não foi possível compartilhar. Tente "Abrir" ou "Baixar".'); } };
    if ($('#fOpen')) $('#fOpen').onclick = () => { const w = window.open(url, '_blank'); if (!w) location.href = url; done(true); };
    $('#fDown').onclick = () => { const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); done(true); };
    $('#fClose').onclick = () => done(false);
  });
}
const safeName = n => String(n).replace(/[^\p{L}\p{N}]+/gu, '_');
function anonymize(ctx, img, viewId, vd) {
  const view = VBY[viewId]; if (view.kind === 'back') return;
  const W = vd.w, H = vd.h, P = k => ({x: vd.pts[k].x * W, y: vd.pts[k].y * H});
  let c, r;
  if (view.kind === 'lat') { const e = P('or'), t = P('to'), h = Math.abs(t.y - e.y) / 0.897, f = vd.face || view.face; r = 0.07 * h; c = {x: e.x + f * 0.45 * r, y: e.y - 0.05 * r}; }
  else { const a = P('orD'), b = P('orE'), t1 = P('toD'), t2 = P('toE'), h = Math.abs((t1.y + t2.y) / 2 - (a.y + b.y) / 2) / 0.897; r = Math.max(0.068 * h, Math.hypot(a.x - b.x, a.y - b.y) * 0.85); c = {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 0.1 * r}; }
  const rx = r, ry = r * 1.25, sx = c.x - rx, sy = c.y - ry, sw = 2 * rx, sh = 2 * ry;
  const n = 7, tmp = document.createElement('canvas'); tmp.width = n; tmp.height = Math.round(n * 1.25);
  tmp.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, tmp.width, tmp.height);
  ctx.save(); ctx.beginPath(); ctx.ellipse(c.x, c.y, rx, ry, 0, 0, 7); ctx.clip(); ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tmp, 0, 0, tmp.width, tmp.height, sx, sy, sw, sh); ctx.restore();
}
const LIM = {db: 500 * 1048576, fotos: 1024 * 1048576};
async function getUso() { const r = await sb.rpc('uso_clinica', {c: S.cl}); if (r.error || !r.data) return null; return r.data; }
async function showUso() {
  const el = $('#uso'); if (!el) return;
  const u = await getUso(); if (!el.isConnected) return;
  if (!u) { el.innerHTML = '<p class="small muted">Não foi possível calcular o espaço agora.</p>'; return; }
  const bar = (lbl, v, lim, extra) => { const p = Math.min(100, Math.round(100 * v / lim)), c = p >= 80 ? 'var(--red)' : p >= 60 ? 'var(--amb)' : 'var(--ok)';
    return `<div style="margin:8px 0"><div class="row" style="justify-content:space-between"><span class="small">${lbl}</span><b class="small">${p}%</b></div><div class="bar"><i style="width:${p}%;background:${c}"></i></div><span class="small muted">${(v / 1048576).toFixed(0)} MB de ${(lim / 1048576).toFixed(0)} MB${extra || ''}</span></div>`; };
  const pf = u.fotos / LIM.fotos, pd = u.db / LIM.db;
  el.innerHTML = bar('Fotos', u.fotos, LIM.fotos, ` · ${u.nfotos} fotos`) + bar('Banco de dados', u.db, LIM.db) +
    (pf >= .8 || pd >= .8 ? '<p class="note small" style="color:var(--red)">O espaço passou de 80%. Arquive as avaliações antigas abaixo para liberar espaço.</p>' : '');
}
async function arquivar(meses) {
  const btn = $('#arqBtn'), st = $('#arqSt'); btn.disabled = true; st.textContent = 'Procurando avaliações…';
  const lim = new Date(); lim.setMonth(lim.getMonth() - meses);
  const corte = lim.getFullYear() + '-' + String(lim.getMonth() + 1).padStart(2, '0') + '-' + String(lim.getDate()).padStart(2, '0');
  const pacs = Object.fromEntries((await S.list('pac')).map(p => [p.id, p]));
  let evs = (await S.list('ava')).filter(e => (meses === 0 || e.data < corte) && VIEWS.some(v => e.views[v.id] && !e.views[v.id].arquivada)).sort((a, b) => a.data.localeCompare(b.data));
  if (!evs.length) { st.textContent = 'Nenhuma avaliação com fotos nesse período.'; btn.disabled = false; return; }
  const total = evs.length; evs = evs.slice(0, 80);
  const zip = new JSZip(), feitos = [];
  let n = 0;
  for (const e of evs) {
    const p = pacs[e.pacId] || {nome: 'Paciente', altura: e.altura, peso: e.peso}, pp = {...p, altura: e.altura || p.altura, peso: e.peso || p.peso};
    const pasta = `${safeName(p.nome)}/${e.data}_${e.id}/`, views = [];
    st.textContent = `Preparando avaliação ${++n} de ${evs.length}…`;
    for (const v of VIEWS) {
      const vd = e.views[v.id]; if (!vd || vd.arquivada) continue;
      const d = await S.get('img_' + e.id + '_' + v.id); if (!d) continue;
      zip.file(pasta + v.id + '_original.jpg', d.d.split(',')[1], {base64: true});
      try { const ann = await renderAnnotated(v.id, {...vd, img: d.d}, pp, 900, false); zip.file(pasta + v.id + '_marcada.jpg', ann.split(',')[1], {base64: true}); } catch (er) {}
      views.push(v.id);
    }
    zip.file(pasta + 'avaliacao.json', JSON.stringify({paciente: p.nome, avaliacao: e}, null, 1));
    if (views.length) feitos.push({e, views});
  }
  st.textContent = 'Compactando…';
  const blob = await zip.generateAsync({type: 'blob'});
  const nome = `Arquivo_Fotos_ate_${evs[evs.length - 1].data}_${today()}.zip`;
  const ok = await saveFile(nome, blob);
  if (!ok) { st.textContent = 'Pacote não salvo. Nada foi apagado.'; btn.disabled = false; return; }
  const conf = await confirmBox(`Confirme que o arquivo ${nome} foi salvo no Google Drive da clínica. Depois disso, as fotos de ${feitos.length} avaliação(ões) serão removidas do app para liberar espaço. As medidas continuam no app.`, 'Já salvei, liberar espaço');
  if (!conf) { st.textContent = 'Nada foi apagado. Gere o pacote de novo quando quiser.'; btn.disabled = false; return; }
  n = 0;
  for (const {e, views} of feitos) {
    st.textContent = `Liberando espaço ${++n} de ${feitos.length}…`;
    for (const v of views) { await S.del('img_' + e.id + '_' + v); e.views[v].arquivada = true; }
    e.arquivadoEm = new Date().toISOString();
    await S.set('ava_' + e.id, e);
    log('Fotos da avaliação de ' + fmtDate(e.data) + ' arquivadas no Google Drive', e.pacId);
  }
  st.textContent = `Pronto: ${feitos.length} avaliação(ões) arquivadas.` + (total > evs.length ? ` Ainda há ${total - evs.length} no período: gere outro pacote.` : '');
  btn.disabled = false; showUso();
}
async function lastBackup() { try { const c = await S.get('cfg_backup'); return c && c.em; } catch (e) { return null; } }
async function backup() {
  const btn = $('#bkBtn'), st = $('#bkSt'); btn.disabled = true;
  st.textContent = 'Lendo dados…';
  const zip = new JSZip(), dados = {};
  for (const t of ['pac', 'ava', 'log', 'cfg']) dados[t] = await S.list(t);
  zip.file('dados.json', JSON.stringify({controladora: CLINICA, geradoEm: new Date().toISOString(), ...dados}, null, 1));
  const keys = [];
  for (const e of dados.ava) for (const v of VIEWS) if (e.views && e.views[v.id]) keys.push('img_' + e.id + '_' + v.id);
  let n = 0;
  for (const k of keys) { const d = await S.get(k); if (d) zip.file('fotos/' + k + '.jpg', d.d.split(',')[1], {base64: true}); st.textContent = `Baixando fotos ${++n} de ${keys.length}…`; }
  st.textContent = 'Compactando…';
  const blob = await zip.generateAsync({type: 'blob'});
  await saveFile(`Backup_AvaliacaoPostural_${today()}.zip`, blob);
  await S.set('cfg_backup', {t: 'cfg', em: new Date().toISOString(), por: S.me});
  log('Backup completo gerado', 'sistema');
  st.textContent = `Backup gerado (${(blob.size / 1048576).toFixed(1)} MB). Guarde o arquivo na pasta da clínica no Google Drive.`; btn.disabled = false;
}
async function exportPatient(pac) {
  const evs = (await S.list('ava')).filter(e => e.pacId === pac.id);
  for (const e of evs) { e.fotos = {}; for (const v of VIEWS) if (e.views[v.id]) { try { const d = await S.get('img_' + e.id + '_' + v.id); if (d) e.fotos[v.id] = d.d; } catch (er) {} } }
  const out = {controladora: CLINICA, geradoEm: new Date().toISOString(), paciente: pac, avaliacoes: evs};
  if (await saveFile(`Dados_${safeName(pac.nome)}.json`, new Blob([JSON.stringify(out, null, 2)], {type: 'application/json'}))) { log('Dados exportados (portabilidade)', pac.id); toast('Arquivo com os dados do paciente gerado.'); }
}
async function deletePatient(pac) {
  if (S.papel !== 'admin') { toast('Só o administrador da clínica pode excluir pacientes.'); return; }
  if (!await confirmBox(`Excluir ${pac.nome} e TODAS as avaliações e fotos? Use quando o titular pedir a eliminação dos dados. Não será possível desfazer.`, 'Excluir tudo')) return;
  try {
    const evs = (await S.list('ava')).filter(e => e.pacId === pac.id);
    for (const e of evs) { for (const v of VIEWS) await S.del('img_' + e.id + '_' + v.id).catch(() => {}); await S.del('ava_' + e.id); }
    await S.del('pac_' + pac.id);
    await log('Paciente e dados eliminados', pac.id);
    toast('Paciente e dados excluídos.'); screenHome();
  } catch (e) { toast('Não foi possível excluir tudo. Tente novamente.'); }
}
const PRIV_EMAIL = 'privacidade@posturelab.com.br';
async function excluirClinica() {
  const nome = CLINICA.nome || 'a clínica';
  if (!confirm(`Excluir ${nome} e TODOS os dados (pacientes, avaliações, fotos e equipe)? Esta ação não pode ser desfeita.`)) return;
  if ((prompt('Para confirmar, digite EXCLUIR em letras maiúsculas.') || '').trim() !== 'EXCLUIR') { toast('Exclusão cancelada.'); return; }
  const st = $('#delSt'); $('#delClin').disabled = true; st.textContent = 'Apagando as fotos…';
  const B = sb.storage.from('fotos');
  for (let i = 0; i < 500; i++) { const r = await B.list(S.cl, {limit: 100}); if (r.error) throw r.error; const files = (r.data || []).filter(o => o.name && o.id); if (!files.length) break; const del = await B.remove(files.map(o => S.cl + '/' + o.name)); if (del.error) throw del.error; }
  st.textContent = 'Apagando os dados…';
  const r = await sb.rpc('excluir_clinica', {c: S.cl}); if (r.error) throw r.error;
  await sb.auth.signOut();
  alert(`A conta da clínica e todos os dados foram excluídos. Para excluir também o seu login, escreva para ${PRIV_EMAIL}.`);
  location.reload();
}
async function screenLgpd() {
  app.innerHTML = `<div class="grid2"><section class="card"><h1>LGPD</h1>
    <p class="muted">Como o app protege os dados dos pacientes da ${esc(CLINICA.nome || 'clínica')}.</p>
    <ul class="small" style="padding-left:18px">
     <li>O consentimento é assinado no contrato de prestação de serviços. No app, basta confirmar no cadastro; fica registrado quando e por quem.</li>
     <li>Só a equipe com acesso concedido pela administração vê os dados. Cada acesso, alteração, PDF e exportação fica registrado no cadastro do paciente.</li>
     <li>O paciente pode pedir cópia dos dados (exportar), correção (editar) ou eliminação (excluir paciente). A revogação do consentimento bloqueia novas avaliações.</li>
     <li>Fotos guardadas em resolução reduzida. Os relatórios ocultam o rosto por padrão.</li></ul>
    <div class="row"><button class="btn" id="lgTerm">Ver termo de consentimento</button></div>
    <h3 style="margin-top:18px">Cópia de segurança</h3>
    <p class="small muted" style="margin-top:0" id="bkInfo">Baixe um arquivo com todos os pacientes, avaliações e fotos e guarde na pasta da clínica no Google Drive. Recomendado uma vez por semana.</p>
    <div class="row"><button class="btn pri" id="bkBtn">Baixar backup completo</button></div><p class="status" id="bkSt"></p>
    <h3 style="margin-top:18px">Espaço usado</h3><div id="uso"><p class="small muted">Calculando…</p></div>
    <h3 style="margin-top:18px">Arquivar avaliações antigas</h3>
    <p class="small muted" style="margin-top:0">Gera um pacote com as fotos das avaliações antigas para guardar no Google Drive da clínica e libera o espaço no app. Medidas, escores, observações e o gráfico de evolução continuam no app.</p>
    <div class="row"><label class="f" style="min-width:200px">Avaliações com mais de<select id="arqIdade"><option value="12">1 ano</option><option value="24" selected>2 anos</option><option value="6">6 meses</option><option value="0">Qualquer data (todas)</option></select></label></div>
    <div class="row" style="margin-top:8px"><button class="btn" id="arqBtn">Gerar pacote para arquivar</button></div><p class="status" id="arqSt"></p></section>
   <section class="card"><h2>Dados da clínica no termo</h2>
    <form id="lgf" class="form">
     <label class="f" style="grid-column:1/-1">Encarregado de dados (DPO)<input name="enc" value="${esc(CFG.enc)}" placeholder="Nome do responsável"></label>
     <label class="f" style="grid-column:1/-1">Canal para pedidos dos titulares<input name="encContato" value="${esc(CFG.encContato)}" placeholder="WhatsApp ${esc(CLINICA.fone)} ou na recepção da clínica"></label>
     <label class="f" style="grid-column:1/-1">Link da política de privacidade (opcional)<input name="politica" type="url" value="${esc(CFG.politica)}" placeholder="https://suaclinica.com.br/privacidade"></label>
     <p class="small muted" style="grid-column:1/-1;margin:0">Controladora: ${esc(CLINICA.razao)}, CNPJ ${esc(CLINICA.cnpj)}.</p>
     <div class="row" style="grid-column:1/-1"><button class="btn pri" type="submit">Salvar</button></div></form>
    <h2 style="margin-top:22px">PostureLab e os dados da sua conta</h2>
    <p class="small muted" style="margin-top:0">Para os dados dos pacientes, a clínica é a controladora e o PostureLab é o operador. Pedidos sobre a conta da clínica e dos usuários (acesso, correção ou exclusão do login): <a href="mailto:${PRIV_EMAIL}">${PRIV_EMAIL}</a>.</p>
    ${S.papel === 'admin' ? `<h3 style="margin-top:18px;color:var(--red)">Excluir a conta da clínica</h3>
    <p class="small muted" style="margin-top:0">Apaga de forma definitiva todos os pacientes, avaliações, fotos, planos de exercícios e a equipe da clínica. Baixe o backup completo antes. Esta ação não pode ser desfeita.</p>
    <div class="row"><button class="btn red" id="delClin">Excluir conta e todos os dados</button></div><p class="status" id="delSt"></p>` : ''}</section></div>`;
  $('#lgTerm').onclick = termModal;
  if ($('#delClin')) $('#delClin').onclick = () => excluirClinica().catch(e => { console.warn(e); $('#delSt').textContent = 'Não foi possível excluir: ' + (e.message || 'erro'); $('#delClin').disabled = false; });
  lastBackup().then(d => { if (d) $('#bkInfo').textContent += ' Último backup: ' + fmtDT(d) + '.'; });
  showUso();
  $('#arqBtn').onclick = () => arquivar(+$('#arqIdade').value).catch(e => { console.warn(e); $('#arqSt').textContent = 'Não foi possível gerar o pacote: ' + (e.message || 'erro'); $('#arqBtn').disabled = false; });
  $('#bkBtn').onclick = () => backup().catch(e => { console.warn(e); $('#bkSt').textContent = 'Não foi possível gerar o backup: ' + (e.message || 'erro'); $('#bkBtn').disabled = false; });
  $('#lgf').onsubmit = async e => {
    e.preventDefault(); const fd = new FormData(e.target);
    CFG = {t: 'cfg', enc: String(fd.get('enc') || '').trim(), encContato: String(fd.get('encContato') || '').trim(), politica: String(fd.get('politica') || '').trim()};
    try { await S.set('cfg_lgpd', CFG); toast('Dados do termo salvos.'); } catch (er) { toast('Não foi possível salvar.'); }
  };
}

/* ================= estado ================= */
let state = {pac: null, ev: null, view: 'ant', sel: null, dirty: false};
function newEval(pac) {
  return {t: 'ava', id: uid(), pacId: pac.id, data: today(), altura: pac.altura, peso: pac.peso, views: {}, notas: ''};
}
const pacOf = ev => ({...state.pac, altura: ev.altura || state.pac.altura, peso: ev.peso || state.pac.peso});

/* ================= telas ================= */
async function screenHome() {
  state.view = 'ant';
  app.innerHTML = `<div class="grid2">
   <section class="card" style="position:relative;overflow:hidden"><img src="mark_grafite.png" alt="" aria-hidden="true" style="position:absolute;right:20px;bottom:-30px;height:200px;opacity:.07;pointer-events:none"><h1>Avaliação postural por foto</h1>
    <p class="muted">Fotografe o paciente em quatro vistas. A IA marca os pontos anatômicos, você ajusta arrastando, e o app calcula desvios, ângulo craniovertebral e o peso efetivo que a cabeça impõe à cervical.</p>
    <div class="row"><button class="btn pri" id="hNew">Novo paciente</button></div>
    <p class="small muted" id="stInfo"></p>
   </section>
   <section class="card"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Pacientes</h2>
    <label class="f" style="flex:1;max-width:260px"><span class="small">Buscar</span><input id="q" type="search" placeholder="Nome do paciente" autocomplete="off"></label></div>
    <div class="list" id="pl" style="margin-top:12px"><p class="muted">Carregando…</p></div></section></div>`;
  $('#stInfo').textContent = `Conectado como ${S.equipe[S.me] || S.me} · ${CLINICA.nome || ''}. Dados salvos no servidor em São Paulo, visíveis apenas para a equipe da clínica.`;
  if (S.clin.teste_ate) { const p = document.createElement('p'); p.className = 'note small'; p.innerHTML = `Teste grátis até <b>${esc(fmtDate(S.clin.teste_ate))}</b> · plano ${esc(S.clin.plano === 'anual' ? 'anual (R$ 990/ano)' : 'mensal (R$ 99/mês)')}. Pagamento ainda não ativado nesta versão de teste.`; $('#stInfo').after(p); }
  $('#hNew').onclick = () => screenPatient(null);
  getUso().then(u => { if (u && (u.fotos / LIM.fotos >= .8 || u.db / LIM.db >= .8) && $('#stInfo')) { const p = document.createElement('p'); p.className = 'note small'; p.style.color = 'var(--red)'; p.innerHTML = 'O espaço do app passou de 80%. <a href="#" id="goArq">Arquivar avaliações antigas</a>'; $('#stInfo').after(p); $('#goArq').onclick = ev => { ev.preventDefault(); screenLgpd(); }; } }).catch(() => {});
  lastBackup().then(d => { if ((!d || Date.now() - new Date(d) > 7 * 864e5) && $('#stInfo')) { const p = document.createElement('p'); p.className = 'note small'; p.innerHTML = `${d ? 'Último backup há mais de 7 dias.' : 'Nenhum backup feito ainda.'} <a href="#" id="goBk">Fazer backup agora</a>`; $('#stInfo').after(p); $('#goBk').onclick = ev => { ev.preventDefault(); screenLgpd(); }; } });
  let pacs = [], evs = [];
  try { [pacs, evs] = await Promise.all([S.list('pac'), S.list('ava')]); } catch (e) { $('#pl').innerHTML = '<p class="muted">Não foi possível ler os dados salvos.</p>'; return; }
  const last = {}; for (const e of evs) if (!last[e.pacId] || e.data > last[e.pacId].data) last[e.pacId] = e;
  const cnt = {}; for (const e of evs) cnt[e.pacId] = (cnt[e.pacId] || 0) + 1;
  const draw = () => {
    const q = $('#q').value.trim().toLowerCase();
    const ls = pacs.filter(p => !q || p.nome.toLowerCase().includes(q)).sort((a, b) => (last[b.id]?.data || '').localeCompare(last[a.id]?.data || '') || a.nome.localeCompare(b.nome));
    $('#pl').innerHTML = ls.length ? ls.map(p => { const l = last[p.id]; const [c, col] = scoreClass(l?.sum?.score);
      return `<button class="item" data-id="${esc(p.id)}"><span style="flex:1"><b>${esc(p.nome)}</b><span class="small muted">${cnt[p.id] || 0} avaliação(ões)${l ? ' · última em ' + esc(fmtDate(l.data)) : ''}</span></span>${l?.sum?.score != null ? `<span class="pill" style="color:${col}">${esc(l.sum.score)} pts</span>` : ''}</button>`; }).join('')
      : `<p class="muted">${pacs.length ? 'Nenhum paciente com esse nome.' : 'Nenhum paciente ainda. Cadastre o primeiro para começar.'}</p>`;
    for (const b of app.querySelectorAll('.item')) b.onclick = () => screenPatientDetail(pacs.find(p => p.id === b.dataset.id));
  };
  $('#q').oninput = draw; draw();
}
function screenPatient(pac) {
  const p = pac || {t: 'pac', id: uid(), nome: '', nasc: '', sexo: '', altura: '', peso: '', obs: '', criado: today()};
  app.innerHTML = `<section class="card" style="max-width:760px;margin:0 auto"><h1>${pac ? 'Editar paciente' : 'Novo paciente'}</h1>
   <form id="pf" class="form">
    <label class="f" style="grid-column:1/-1">Nome completo<input name="nome" required value="${esc(p.nome)}" autocomplete="off"></label>
    <label class="f">Data de nascimento<input name="nasc" type="text" inputmode="numeric" placeholder="dd/mm/aaaa" maxlength="10" autocomplete="off" value="${esc(fmtDate(p.nasc))}"></label>
    <label class="f">Sexo<select name="sexo"><option value="">Não informado</option><option ${p.sexo === 'F' ? 'selected' : ''} value="F">Feminino</option><option ${p.sexo === 'M' ? 'selected' : ''} value="M">Masculino</option></select></label>
    <label class="f">Altura (cm)<input name="altura" type="number" inputmode="decimal" min="80" max="230" required value="${esc(p.altura)}"></label>
    <label class="f">Peso (kg)<input name="peso" type="number" inputmode="decimal" min="20" max="300" value="${esc(p.peso)}"></label>
    <label class="f" style="grid-column:1/-1">Queixa principal / observações<textarea name="obs" rows="3">${esc(p.obs)}</textarea></label>
    <fieldset class="lg" id="respBox" style="grid-column:1/-1;${ehMenor(p) ? '' : 'display:none'}"><legend>Responsável legal (paciente menor de 18 anos)</legend>
     <label class="f">Nome do responsável<input name="respNome" value="${esc(p.resp?.nome || '')}" autocomplete="off"></label>
     <label class="f">Vínculo<select name="respPar">${['Mãe', 'Pai', 'Responsável legal ou tutor'].map(v => `<option ${p.resp?.parentesco === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
     <p class="small muted" style="margin:0">Pela LGPD, os dados de menores só podem ser tratados com o consentimento de um dos pais ou do responsável legal.</p></fieldset>
    <p class="small muted" style="grid-column:1/-1;margin:0">A altura converte pixels em centímetros. O peso ajusta a massa estimada da cabeça (6,9% do peso corporal).</p>
    <fieldset class="lg" style="grid-column:1/-1"><legend>LGPD</legend>
     ${consentValid(p) ? `<p class="small" style="margin:0">Consentimento registrado em <b>${esc(fmtDT(p.lgpd.em))}</b>.</p>`
     : `<label class="ck"><input type="checkbox" name="ok"> <span id="okTxt">${ehMenor(p) ? 'O responsável legal assinou o consentimento LGPD pelo paciente (contrato de prestação de serviços).' : 'Paciente assinou o consentimento LGPD (contrato de prestação de serviços).'}</span></label>`}
    </fieldset>
    <div class="row" style="grid-column:1/-1"><button class="btn pri" type="submit">${pac ? 'Salvar' : 'Salvar e iniciar avaliação'}</button><button class="btn" type="button" id="pCancel">Cancelar</button></div>
   </form></section>`;

  $('#pCancel').onclick = () => pac ? screenPatientDetail(pac) : screenHome();
  const nascEl = $('#pf').nasc;
  nascEl.oninput = () => { const v = nascEl.value.replace(/\D/g, '').slice(0, 8); nascEl.value = v.length > 4 ? `${v.slice(0, 2)}/${v.slice(2, 4)}/${v.slice(4)}` : v.length > 2 ? `${v.slice(0, 2)}/${v.slice(2)}` : v; nascEl.setCustomValidity(''); updResp(); };
  const updResp = () => { const m = nascEl.value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/), menor = !!m && ehMenor({nasc: `${m[3]}-${m[2]}-${m[1]}`}); $('#respBox').style.display = menor ? '' : 'none'; if ($('#okTxt')) $('#okTxt').textContent = menor ? 'O responsável legal assinou o consentimento LGPD pelo paciente (contrato de prestação de serviços).' : 'Paciente assinou o consentimento LGPD (contrato de prestação de serviços).'; };
  $('#pf').onsubmit = async e => {
    e.preventDefault(); const fd = new FormData(e.target);
    const nv = String(fd.get('nasc') || '').trim();
    if (nv) {
      const m = nv.match(/^(\d{2})\/(\d{2})\/(\d{4})$/), dt = m && new Date(+m[3], +m[2] - 1, +m[1]);
      if (!m || dt.getDate() !== +m[1] || dt.getMonth() !== +m[2] - 1 || +m[3] < 1900 || dt > new Date()) { toast('Data de nascimento inválida. Use dd/mm/aaaa.'); e.target.nasc.focus(); return; }
      fd.set('nasc', `${m[3]}-${m[2]}-${m[1]}`);
    }
    for (const k of ['nome', 'nasc', 'sexo', 'altura', 'peso', 'obs']) p[k] = String(fd.get(k) || '').trim();
    const menor = ehMenor(p);
    if (menor) { const rn = String(fd.get('respNome') || '').trim(); if (!rn) { toast('Paciente menor de 18 anos: informe o nome do responsável legal.'); e.target.respNome.focus(); return; } p.resp = {nome: rn, parentesco: String(fd.get('respPar') || '')}; }
    let novoTermo = false;
    if (!consentValid(p)) {
      if (fd.get('ok')) { p.lgpd = {aceito: true, origem: 'contrato', em: new Date().toISOString(), por: S.me || '', ...(menor ? {resp: p.resp.nome, vinculo: p.resp.parentesco} : {})}; novoTermo = true; }
      else if (!pac) { toast(menor ? 'Confirme que o responsável legal assinou o consentimento LGPD.' : 'Confirme que o paciente assinou o consentimento LGPD no contrato.'); return; }
    }
    try { await S.set('pac_' + p.id, p); } catch (er) { toast('Não foi possível salvar o paciente.'); return; }
    log(pac ? 'Cadastro alterado' : 'Paciente cadastrado', p.id);
    if (novoTermo) log(menor ? `Consentimento LGPD confirmado pelo responsável legal (${p.resp.parentesco})` : 'Consentimento LGPD confirmado (contrato)', p.id);
    state.pac = p;
    if (pac) screenPatientDetail(p); else { state.ev = newEval(p); state.view = 'ant'; screenEval(); }
  };
}
async function screenPatientDetail(pac) {
  state.pac = pac;
  app.innerHTML = `<section class="card"><div class="row" style="justify-content:space-between;align-items:flex-start"><div><h1>${esc(pac.nome)}</h1>
    <p class="muted" style="margin:0">${pac.nasc ? esc(idade(pac.nasc)) + ' anos · ' : ''}${esc(pac.altura)} cm${pac.peso ? ' · ' + esc(pac.peso) + ' kg' : ''}</p>
    ${pac.obs ? `<p class="small">${esc(pac.obs)}</p>` : ''}</div>
    <div class="row"><button class="btn" id="dEdit">Editar dados</button>${consentValid(pac) ? '<button class="btn pri" id="dNew">Nova avaliação</button>' : '<button class="btn pri" id="dCons">Confirmar consentimento</button>'}</div></div>
    ${consentValid(pac) ? '' : `<p class="note" style="margin:12px 0 0;color:var(--red)">${pac.lgpd?.revogado ? 'Consentimento revogado em ' + esc(fmtDT(pac.lgpd.revogado)) + '. Novas avaliações estão bloqueadas.' : 'Consentimento LGPD não confirmado. Confirme a assinatura do contrato antes de novas avaliações.'}</p>`}</section>
   <section class="card" style="margin-top:16px"><h2>Evolução</h2><div id="evo"></div><div class="list" id="el" style="margin-top:12px"><p class="muted">Carregando…</p></div></section>
   <section class="card" style="margin-top:16px"><h3>LGPD</h3>
    <p class="small" style="margin-top:0">${consentValid(pac) ? `Consentimento confirmado em ${esc(fmtDT(pac.lgpd.em))} (contrato).` : 'Nenhum consentimento válido.'}</p>
    <div class="row"><button class="btn" id="lExp">Exportar dados</button>${consentValid(pac) ? '<button class="btn red" id="lRev">Revogar consentimento</button>' : ''}${S.papel === 'admin' ? '<button class="btn red" id="lDel">Excluir paciente</button>' : ''}</div>
    <details style="margin-top:12px"><summary class="small" style="cursor:pointer;min-height:32px">Registro de acessos</summary><div id="logs" class="small" style="margin-top:8px">Carregando…</div></details></section>`;
  $('#dEdit').onclick = () => screenPatient(pac);
  if ($('#dNew')) $('#dNew').onclick = () => { state.ev = newEval(pac); state.view = 'ant'; screenEval(); };
  if ($('#dCons')) $('#dCons').onclick = () => { if (pac.lgpd && pac.lgpd.revogado) { pac.lgpdAnterior = pac.lgpd; pac.lgpd = null; } screenPatient(pac); };
  $('#lExp').onclick = () => exportPatient(pac).catch(() => toast('Não foi possível exportar.'));
  if ($('#lDel')) $('#lDel').onclick = () => deletePatient(pac);
  if ($('#lRev')) $('#lRev').onclick = async () => {
    if (!await confirmBox('Registrar a revogação do consentimento? As avaliações já feitas continuam guardadas até o paciente pedir a exclusão, e novas avaliações ficam bloqueadas.', 'Revogar')) return;
    pac.lgpd.revogado = new Date().toISOString();
    try { await S.set('pac_' + pac.id, pac); await log('Consentimento revogado', pac.id); toast('Revogação registrada.'); } catch (e) { toast('Não foi possível salvar.'); }
    screenPatientDetail(pac);
  };
  S.logs(pac.id).then(async ls => {
    ls.sort((a, b) => b.em.localeCompare(a.em)); ls = ls.slice(0, 40);
    const nm = await names(ls.map(l => l.por).filter(Boolean));
    const el = $('#logs'); if (!el) return;
    el.innerHTML = ls.length ? `<table><tbody>${ls.map(l => `<tr><td class="n" style="text-align:left">${esc(fmtDT(l.em))}</td><td>${esc(l.acao)}</td><td class="muted">${esc(nm[l.por] || (l.por || 'Sem registro'))}</td></tr>`).join('')}</tbody></table>` : 'Nenhum registro.';
  }).catch(() => { const el = $('#logs'); if (el) el.textContent = 'Não foi possível ler o registro.'; });
  let evs = [];
  try { evs = (await S.list('ava')).filter(e => e.pacId === pac.id).sort((a, b) => a.data.localeCompare(b.data)); } catch (e) {}
  $('#evo').innerHTML = evs.length > 1 ? evoChart(evs) + '<div class="row" style="margin-top:8px"><button class="btn pri" id="dCmp">Comparar avaliações</button></div>' : '<p class="small muted">O gráfico de evolução e a comparação aparecem a partir da segunda avaliação. Para reavaliar, use Nova avaliação.</p>';
  if ($('#dCmp')) $('#dCmp').onclick = () => screenCompare(pac, evs);
  $('#el').innerHTML = evs.length ? evs.slice().reverse().map(e => { const [c, col] = scoreClass(e.sum?.score);
    return `<div class="item" style="cursor:default"><span style="flex:1"><b>${esc(fmtDate(e.data))}</b><span class="small muted">${esc(c)}${e.sum?.headKg ? ' · cabeça ' + f1(e.sum.headKg) + ' kg' : ''}${e.sum?.cva ? ' · CVA ' + f1(e.sum.cva) + '°' : ''}</span></span>
     <span class="pill" style="color:${col}">${e.sum?.score ?? '–'} pts</span><button class="btn" data-open="${esc(e.id)}">Abrir</button><button class="btn red" data-del="${esc(e.id)}" aria-label="Excluir avaliação">Excluir</button></div>`; }).join('')
    : '<p class="muted">Nenhuma avaliação ainda.</p>';
  for (const b of app.querySelectorAll('[data-open]')) b.onclick = () => openEval(evs.find(e => e.id === b.dataset.open));
  for (const b of app.querySelectorAll('[data-del]')) b.onclick = async () => {
    if (!await confirmBox('Excluir esta avaliação e as fotos dela? Não será possível desfazer.', 'Excluir')) return;
    const ev = evs.find(e => e.id === b.dataset.del);
    try { for (const v of VIEWS) await S.del('img_' + ev.id + '_' + v.id).catch(() => {}); await S.del('ava_' + ev.id); toast('Avaliação excluída.'); } catch (er) { toast('Não foi possível excluir.'); }
    screenPatientDetail(pac);
  };
}
function idade(n) { const b = new Date(n + 'T12:00:00'), t = new Date(); let a = t.getFullYear() - b.getFullYear(); if (t.getMonth() < b.getMonth() || (t.getMonth() === b.getMonth() && t.getDate() < b.getDate())) a--; return a; }
function evoChart(evs) {
  const W = 640, H = 170, pad = 30, n = evs.length;
  const x = i => pad + (W - 2 * pad) * (n === 1 ? .5 : i / (n - 1)), y = v => H - 24 - (H - 48) * v / 100;
  const pts = evs.map((e, i) => [x(i), y(e.sum?.score ?? 0)]);
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-height:200px" role="img" aria-label="Evolução do escore postural">
   ${[50, 70, 85].map(v => `<line x1="${pad}" x2="${W - pad}" y1="${y(v)}" y2="${y(v)}" stroke="currentColor" stroke-opacity=".12"/><text x="4" y="${y(v) + 4}" font-size="11" fill="currentColor" opacity=".55">${v}</text>`).join('')}
   <polyline fill="none" stroke="#21B6A8" stroke-width="3" stroke-linejoin="round" points="${pts.map(p => p.join(',')).join(' ')}"/>
   ${pts.map((p, i) => `<circle cx="${p[0]}" cy="${p[1]}" r="5" fill="#123B4A" stroke="#39D9F2" stroke-width="2"/><text x="${p[0]}" y="${p[1] - 10}" text-anchor="middle" font-size="12" font-weight="600" fill="currentColor">${esc(evs[i].sum?.score ?? '')}</text><text x="${p[0]}" y="${H - 6}" text-anchor="middle" font-size="11" fill="currentColor" opacity=".6">${esc(fmtDate(evs[i].data).slice(0, 5))}</text>`).join('')}</svg>`;
}
async function openEval(ev) {
  app.innerHTML = '<p class="muted">Abrindo avaliação…</p>';
  const e = JSON.parse(JSON.stringify(ev));
  for (const v of VIEWS) if (e.views[v.id]) { e.views[v.id].saved = true; if (e.views[v.id].arquivada) continue; try { const d = await S.get('img_' + e.id + '_' + v.id); if (d) e.views[v.id].img = d.d; } catch (er) {} }
  state.ev = e; state.view = 'ant'; log('Avaliação de ' + fmtDate(e.data) + ' visualizada', e.pacId); screenResult();
}

/* ---------- captura e ajuste ---------- */
function screenEval() {
  const ev = state.ev, pac = state.pac;
  if (!consentValid(pac) && !Object.keys(ev.views).length) { toast('Confirme o consentimento LGPD do paciente antes de fotografar.'); return screenPatient(pac); }
  app.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:10px"><div><h2 style="margin:0">${esc(pac.nome)}</h2><span class="small muted">Avaliação de ${esc(fmtDate(ev.data))} · ${esc(ev.altura)} cm${ev.peso ? ' · ' + esc(ev.peso) + ' kg' : ''}</span></div>
   <button class="btn pri" id="toRes">Ver resultado</button></div>
   <div class="tabs" role="tablist">${VIEWS.map(v => `<button class="tab" role="tab" data-v="${v.id}" aria-selected="${v.id === state.view}"><span class="dot ${ev.views[v.id] ? 'on' : ''}"></span>${v.name}</button>`).join('')}</div>
   <div class="work"><div><div class="stage" id="stage"></div><p class="status" id="st"></p></div><aside class="card" id="side"></aside></div>`;
  for (const b of app.querySelectorAll('.tab')) b.onclick = () => { state.view = b.dataset.v; state.sel = null; screenEval(); };
  $('#toRes').onclick = () => { if (!Object.keys(ev.views).length) return toast('Adicione ao menos uma foto.'); screenResult(); };
  const vd = ev.views[state.view];
  if (vd && !vd.img) { $('#stage').innerHTML = '<div class="drop"><p>A foto desta vista foi arquivada no Google Drive.<br>As medidas continuam salvas, mas os pontos não podem ser ajustados.</p></div>'; $('#side').innerHTML = metricsTable(compute(state.view, vd, pacOf(ev)).M); return; }
  if (!vd) drawDrop(); else drawEditor();
}
function silhouette(kind, viewId) {
  const src = {ant: 'boneco_frente.png', post: 'boneco_costas.png', latD: 'boneco_lado_d.png', latE: 'boneco_lado.png'}[viewId] || 'boneco_frente.png';
  return `<div style="position:relative;height:230px;display:flex;justify-content:center" aria-hidden="true"><img class="holo" src="${src}" alt="" style="height:230px;width:auto"><span style="position:absolute;left:50%;top:-6px;bottom:-6px;border-left:1.5px dashed rgba(57,217,242,.9);z-index:1"></span></div>`;
}
function drawDrop() {
  const v = VBY[state.view];
  $('#stage').innerHTML = `<div class="drop">${silhouette(v.kind, v.id)}<div><b>${v.name}</b><p style="margin:.3em 0 0;max-width:340px">${v.hint}</p></div>
   <div class="row" style="justify-content:center"><label class="btn gold">Tirar foto<input type="file" accept="image/*" capture="environment" hidden id="fCam"></label><label class="btn" style="background:transparent;color:#fff">Escolher da galeria<input type="file" accept="image/*" hidden id="fGal"></label></div></div>`;
  $('#side').innerHTML = `<h3>Como fotografar</h3><ul class="small" style="padding-left:18px;margin:0">
   <li>Câmera na altura do umbigo, a 2,5 a 3 m, celular na vertical e nivelado (de preferência em tripé).</li>
   <li>Corpo inteiro na foto, da cabeça aos pés, com um pouco de chão visível.</li>
   <li>Fundo liso e roupa justa ou de banho; cabelo preso, orelhas à mostra.</li>
   <li>Paciente descalço, em posição natural, olhando para o horizonte.</li>
   <li>Use a mesma distância e posição em todas as reavaliações.</li></ul>`;
  for (const id of ['fCam', 'fGal']) $('#' + id).onchange = e => { const f = e.target.files[0]; if (f) ingest(f); };
  const st = $('#stage');
  st.ondragover = e => e.preventDefault();
  st.ondrop = e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && f.type.startsWith('image/')) ingest(f); };
}
async function ingest(file) {
  const view = VBY[state.view], st = $('#st');
  st.textContent = 'Preparando a foto…';
  let c; try { c = await fileToCanvas(file); } catch (e) { st.textContent = 'Não consegui abrir essa imagem. Tente outra foto.'; return; }
  const vd = {w: c.width, h: c.height, img: c.toDataURL('image/jpeg', 0.88), face: view.face || 0, auto: false};
  st.textContent = 'Detectando os pontos anatômicos com IA… (na primeira vez pode levar alguns segundos)';
  try {
    const lm = await detect(c);
    if (lm && lm.length >= 31) { const r = fromLandmarks(view, lm, c.width, c.height); vd.pts = r.pts; if (r.face) vd.face = r.face; vd.auto = true; }
  } catch (e) { console.warn(e); }
  if (!vd.pts) { vd.pts = templatePts(view); }
  state.ev.views[state.view] = vd; state.dirty = true;
  screenEval();
  $('#st').textContent = vd.auto ? 'Pontos detectados. Confira cada marca e arraste para ajustar com precisão.' : 'Não foi possível detectar automaticamente. Posicionei um modelo: arraste cada ponto até o local correto.';
}
function drawEditor() {
  const viewId = state.view, view = VBY[viewId], vd = state.ev.views[state.view], pac = pacOf(state.ev);
  const stage = $('#stage'); stage.innerHTML = '<canvas id="cv" tabindex="0" aria-label="Foto com pontos anatômicos. Selecione um ponto na lista e use as setas para mover."></canvas>';
  const cv = $('#cv'), ctx = cv.getContext('2d');
  const defs = PTS[view.kind === 'front' ? 'front' : view.kind === 'back' ? 'back' : 'lat'];
  let img, s = 1, drag = null, grid = true, hover = null;
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const fit = () => {
    if (!cv.isConnected) return;
    const cw = stage.clientWidth, mh = Math.max(360, window.innerHeight * 0.74);
    s = Math.min(cw / vd.w, mh / vd.h);
    cv.style.width = vd.w * s + 'px'; cv.style.height = vd.h * s + 'px';
    cv.width = Math.round(vd.w * s * dpr); cv.height = Math.round(vd.h * s * dpr);
    draw();
  };
  const draw = () => {
    if (!img || !cv.isConnected) return;
    ctx.setTransform(dpr * s, 0, 0, dpr * s, 0, 0);
    ctx.clearRect(0, 0, vd.w, vd.h); ctx.drawImage(img, 0, 0, vd.w, vd.h);
    drawOverlay(ctx, viewId, vd, pac, 1 / s, {grid, sel: state.sel, labels: true});
    const act = drag || hover;
    if (drag) { // lupa
      const q = vd.pts[drag]; const px = q.x * vd.w, py = q.y * vd.h;
      const R = 70 / s, z = 2.6, cx = (px < vd.w / 2 ? vd.w - R - 10 / s : R + 10 / s), cy = R + 10 / s;
      ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.closePath(); ctx.clip();
      ctx.fillStyle = '#000'; ctx.fillRect(cx - R, cy - R, 2 * R, 2 * R);
      ctx.drawImage(img, px - R / z, py - R / z, 2 * R / z, 2 * R / z, cx - R, cy - R, 2 * R, 2 * R);
      ctx.strokeStyle = COL.red; ctx.lineWidth = 1.5 / s; ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();
      ctx.restore(); ctx.save(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 3 / s; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.stroke(); ctx.restore();
    }
    void act;
  };
  const pos = e => { const r = cv.getBoundingClientRect(); return {x: (e.clientX - r.left) / s, y: (e.clientY - r.top) / s}; };
  const nearest = (q, lim) => { let best = null, bd = lim; for (const [k] of defs) { const p = vd.pts[k]; const d = Math.hypot(p.x * vd.w - q.x, p.y * vd.h - q.y); if (d < bd) { bd = d; best = k; } } return best; };
  cv.onpointerdown = e => { const q = pos(e); const k = nearest(q, 34 / s); if (k) { drag = k; state.sel = k; cv.setPointerCapture(e.pointerId); move(q); side(); } };
  const move = q => { const p = vd.pts[drag]; p.x = Math.max(0, Math.min(1, q.x / vd.w)); p.y = Math.max(0, Math.min(1, q.y / vd.h)); state.dirty = true; draw(); metricsPanel(); };
  cv.onpointermove = e => { if (drag) move(pos(e)); else { const k = nearest(pos(e), 24 / s); cv.style.cursor = k ? 'grab' : 'crosshair'; } };
  cv.onpointerup = cv.onpointercancel = () => { drag = null; draw(); };
  cv.onkeydown = e => {
    if (!state.sel) return; const st = (e.shiftKey ? 6 : 1);
    const d = {ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st]}[e.key]; if (!d) return;
    e.preventDefault(); const p = vd.pts[state.sel]; p.x = Math.max(0, Math.min(1, p.x + d[0] / vd.w)); p.y = Math.max(0, Math.min(1, p.y + d[1] / vd.h)); state.dirty = true; draw(); metricsPanel();
  };
  const side = () => {
    $('#side').innerHTML = `<h3>${view.name}</h3>
     <p class="small muted" style="margin-top:0">Toque e arraste os pontos. Uma lupa aparece para precisão. No computador, selecione um ponto e use as setas.</p>
     <div class="chips" id="chips">${defs.map(([k, l]) => `<button class="chip" data-k="${k}" aria-pressed="${state.sel === k}">${l}</button>`).join('')}</div>
     ${view.kind === 'lat' ? `<p class="small" style="margin:10px 0 0"><b>C7:</b> estimado pela IA. Palpe o processo espinhoso de C7 e ajuste para maior precisão do CVA.</p>
       <div class="row" style="margin-top:8px"><button class="btn" id="flip">Paciente olhando para ${vd.face > 0 ? 'a direita' : 'a esquerda'} da foto ⇄</button></div>` : ''}
     <div class="row" style="margin-top:10px"><button class="btn" id="gridB">${grid ? 'Ocultar' : 'Mostrar'} grade</button><button class="btn" id="redo">Trocar foto</button><button class="btn red" id="rm">Remover</button></div>
     <div id="mp" style="margin-top:14px"></div>`;
    for (const b of $('#side').querySelectorAll('.chip')) b.onclick = () => { state.sel = b.dataset.k; side(); draw(); cv.focus(); };
    $('#gridB').onclick = () => { grid = !grid; side(); draw(); };
    $('#redo').onclick = () => { delete state.ev.views[state.view]; screenEval(); };
    $('#rm').onclick = async () => { if (await confirmBox('Remover a foto desta vista?', 'Remover')) { delete state.ev.views[state.view]; state.dirty = true; screenEval(); } };
    if ($('#flip')) $('#flip').onclick = () => {
      vd.face = -(vd.face || view.face); const c = vd.pts.c7, o = vd.pts.om;
      c.x = o.x - (c.x - o.x); state.dirty = true; side(); draw();
    };
    metricsPanel();
  };
  const metricsPanel = () => {
    const el = $('#mp'); if (!el) return;
    const r = compute(viewId, vd, pac);
    el.innerHTML = metricsTable(r.M) + (r.extra ? headBox(r.extra) : '');
  };
  loadImg(vd.img).then(i => { img = i; fit(); });
  side();
  const ro = new ResizeObserver(() => { if (!cv.isConnected) { ro.disconnect(); return; } fit(); }); ro.observe(stage);
}
function metricsTable(M) {
  return `<table><thead><tr><th>Medida</th><th style="text-align:right">Valor</th><th>Achado</th></tr></thead><tbody>${M.map(m => `<tr><td>${esc(m.label)}</td><td class="n">${f1(m.val)} ${esc(m.unit)}</td><td><span class="sev s${m.s}">${SEVTXT[m.s]}</span><div class="small muted">${esc(m.txt)}</div></td></tr>`).join('')}</tbody></table>`;
}
function headBox(e) {
  return `<div class="note" style="margin-top:12px"><b>Carga na cervical</b><br>Modelo angular (Hansraj): <b>${f1(e.kg)} kg</b> (flexão equivalente de ${f1(e.flex)}°)<br>Modelo por translação (Kapandji): ${f1(e.kap)} kg<br>Torque estimado em C7: ${f1(e.torque)} N·m</div>`;
}

/* ---------- comparação de avaliações ---------- */
async function screenCompare(pac, evs, idA, idB) {
  evs = evs.slice().sort((a, b) => a.data.localeCompare(b.data));
  idA = idA || evs[0].id; idB = idB || evs[evs.length - 1].id;
  const opt = sel => evs.map(e => `<option value="${esc(e.id)}" ${e.id === sel ? 'selected' : ''}>${esc(fmtDate(e.data))}${e.sum?.score != null ? ' · ' + esc(e.sum.score) + ' pts' : ''}</option>`).join('');
  app.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:12px"><div><h1 style="margin:0">${esc(pac.nome)}</h1><span class="muted">Comparação de avaliações</span></div>
   <div class="row"><button class="btn" id="cBack">Voltar ao paciente</button><button class="btn pri" id="cPdf" disabled>Gerar PDF da reavaliação</button></div></div>
   <section class="card"><div class="form"><label class="f">Antes<select id="cA">${opt(idA)}</select></label><label class="f">Depois<select id="cB">${opt(idB)}</select></label></div></section>
   <div id="cOut"><p class="muted" style="margin-top:16px">Carregando as avaliações…</p></div>`;
  $('#cBack').onclick = () => screenPatientDetail(pac);
  $('#cA').onchange = $('#cB').onchange = () => screenCompare(pac, evs, $('#cA').value, $('#cB').value);
  const load = async ev => { const e = JSON.parse(JSON.stringify(ev)); for (const v of VIEWS) if (e.views[v.id] && !e.views[v.id].arquivada) { try { const d = await S.get('img_' + e.id + '_' + v.id); if (d) e.views[v.id].img = d.d; } catch (er) {} } return e; };
  const [A, B] = await Promise.all([load(evs.find(e => e.id === idA)), load(evs.find(e => e.id === idB))]);
  const pA = {...pac, altura: A.altura || pac.altura, peso: A.peso || pac.peso}, pB = {...pac, altura: B.altura || pac.altura, peso: B.peso || pac.peso};
  const sA = summarize(A, pA), sB = summarize(B, pB);
  log(`Comparação ${fmtDate(A.data)} x ${fmtDate(B.data)} visualizada`, pac.id);
  if (A.id === B.id) { $('#cOut').innerHTML = '<p class="note" style="margin-top:16px">Escolha duas avaliações diferentes.</p>'; return; }
  $('#cPdf').disabled = false; $('#cPdf').onclick = () => makeComparePdf(pac, A, B, sA, sB, pA, pB);
  const dEl = (a, b, unit, upGood, dec = 1) => {
    if (a == null || b == null) return '<span class="muted">–</span>';
    const d = b - a, eq = Math.abs(d) < (dec ? 0.05 : 0.5), good = upGood ? d > 0 : d < 0;
    return eq ? `<b style="color:var(--mute)">0${unit}</b>` : `<b style="color:${good ? 'var(--ok)' : 'var(--red)'}">${d > 0 ? '+' : ''}${dec ? f1(d) : f0(d)}${unit}</b>`;
  };
  const big = (lbl, a, b, unit, upGood, dec = 1) => `<div class="card"><h3>${lbl}</h3><div class="row" style="gap:18px;align-items:baseline"><span class="muted">${a == null ? '–' : (dec ? f1(a) : f0(a)) + unit}</span><span aria-hidden="true">→</span><span class="big" style="font-size:clamp(32px,6vw,48px)">${b == null ? '–' : (dec ? f1(b) : f0(b)) + unit}</span></div><p style="margin:.4em 0 0">${dEl(a, b, unit, upGood, dec)}</p></div>`;
  let html = `<section class="hero" style="margin-top:16px">${big('Escore postural', sA.score, sB.score, ' pts', true, 0)}${big('Peso efetivo da cabeça', sA.headKg, sB.headKg, ' kg', false)}${big('CVA médio', sA.cva, sB.cva, '°', true)}</section>
   <section class="card" style="margin-top:16px"><h3>Por região</h3>${Object.entries(REG).map(([k, n]) => { const a = sA.regs[k], b = sB.regs[k];
     return `<div style="margin:12px 0"><div class="row" style="justify-content:space-between"><span class="small">${n}</span><span class="small">${a ?? '–'} → <b>${b ?? '–'}</b> ${dEl(a, b, '', true, 0)}</span></div>
      <div class="bar" style="margin-top:4px;opacity:.55"><i style="width:${a ?? 0}%;background:${scoreClass(a)[1]}"></i></div><div class="bar" style="margin-top:3px"><i style="width:${b ?? 0}%;background:${scoreClass(b)[1]}"></i></div></div>`; }).join('')}
     <p class="small muted" style="margin:0">Barra clara: antes. Barra forte: depois.</p></section>`;
  for (const v of VIEWS) {
    if (!sA.res[v.id] && !sB.res[v.id]) continue;
    const mA = sA.res[v.id]?.M || [], mB = sB.res[v.id]?.M || [], ids = [...new Set([...mA, ...mB].map(m => m.id))];
    const rows = ids.map(id => { const a = mA.find(m => m.id === id), b = mB.find(m => m.id === id), lab = (a || b).label, unit = (a || b).unit;
      const upGood = id === 'cva';
      return `<tr><td>${esc(lab)}</td><td class="n">${a ? f1(a.val) + ' ' + esc(unit) : '–'}${a ? ` <span class="sev s${a.s}">${SEVTXT[a.s]}</span>` : ''}</td><td class="n">${b ? f1(b.val) + ' ' + esc(unit) : '–'}${b ? ` <span class="sev s${b.s}">${SEVTXT[b.s]}</span>` : ''}</td><td class="n">${a && b ? dEl(a.val, b.val, '', upGood) : '–'}</td></tr>`; }).join('');
    html += `<section class="card" style="margin-top:16px"><h2>${v.name}</h2>
     <div class="grid2"><figure style="margin:0"><figcaption class="small muted">Antes · ${esc(fmtDate(A.data))}</figcaption><img id="ca_${v.id}" alt="${v.name} antes" style="width:100%;border-radius:10px;display:block;min-height:40px;background:var(--soft)"></figure>
      <figure style="margin:0"><figcaption class="small muted">Depois · ${esc(fmtDate(B.data))}</figcaption><img id="cb_${v.id}" alt="${v.name} depois" style="width:100%;border-radius:10px;display:block;min-height:40px;background:var(--soft)"></figure></div>
     <div class="scroll" style="margin-top:12px"><table><thead><tr><th>Medida</th><th style="text-align:right">Antes</th><th style="text-align:right">Depois</th><th style="text-align:right">Variação</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
  }
  html += `<p class="small muted" style="margin-top:12px">Verde indica melhora e vermelho piora. Para comparar com fidelidade, fotografe sempre na mesma distância, altura da câmera e posição dos pés.</p>`;
  $('#cOut').innerHTML = html;
  for (const v of VIEWS) {
    if (A.views[v.id]?.img) renderAnnotated(v.id, A.views[v.id], pA, 600, A.ocultar !== false).then(u => { const i = $('#ca_' + v.id); if (i) i.src = u; });
    else { const i = $('#ca_' + v.id); if (i) i.replaceWith(Object.assign(document.createElement('p'), {className: 'small muted', textContent: 'Sem foto nesta vista (ou foto arquivada).'})); }
    if (B.views[v.id]?.img) renderAnnotated(v.id, B.views[v.id], pB, 600, B.ocultar !== false).then(u => { const i = $('#cb_' + v.id); if (i) i.src = u; });
    else { const i = $('#cb_' + v.id); if (i) i.replaceWith(Object.assign(document.createElement('p'), {className: 'small muted', textContent: 'Sem foto nesta vista (ou foto arquivada).'})); }
  }
}

async function makeComparePdf(pac, A, B, sA, sB, pA, pB) {
  const btn = $('#cPdf'); btn.disabled = true; btn.textContent = 'Gerando…';
  try {
    const {jsPDF} = await loadJsPdf();
    const doc = new jsPDF({unit: 'mm', format: 'a4'});
    const INK = [15, 47, 59], MU = [90, 111, 120], OK = [63, 127, 79], BAD = [193, 18, 31];
    const BL = hexRgb(S.clin.cor || '#123b4a'), GD = [33, 182, 168];
    const SC = [[63, 127, 79], [183, 121, 31], [212, 84, 26], [193, 18, 31]];
    const W = 210, M = 14;
    const {header, footer} = pdfFrame(doc);
    const seloM = null;
    const num = (v, dec) => v == null ? '-' : dec ? f1(v) : f0(v);
    const delta = (a, b, upGood, dec, unit = '') => {
      if (a == null || b == null) return {t: '-', c: MU};
      const d = b - a; if (Math.abs(d) < (dec ? 0.05 : 0.5)) return {t: '0' + unit, c: MU};
      return {t: (d > 0 ? '+' : '') + (dec ? f1(d) : f0(d)) + unit, c: (upGood ? d > 0 : d < 0) ? OK : BAD};
    };
    const dias = Math.round((new Date(B.data + 'T12:00:00') - new Date(A.data + 'T12:00:00')) / 864e5);
    // página 1
    header('Reavaliação Postural'); footer();
    if (seloM) doc.addImage(seloM, 'PNG', W - 92, 196, 80, 80);
    let y = 34;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.text(pac.nome, M, y);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(...MU);
    doc.text(`Avaliação de ${fmtDate(B.data)} comparada com ${fmtDate(A.data)}${dias > 0 ? `  ·  intervalo de ${dias} dias` : ''}`, M, y + 6);
    doc.setTextColor(...INK);
    y = 48;
    const box = (x, title, a, b, unit, upGood, dec) => {
      doc.setDrawColor(220); doc.roundedRect(x, y, 58, 46, 3, 3);
      doc.setFontSize(10); doc.setTextColor(...MU); doc.text(title, x + 5, y + 8);
      doc.setFontSize(10); doc.text(`Antes: ${num(a, dec)}${a == null ? '' : unit}`, x + 5, y + 16);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(24); doc.setTextColor(...INK); doc.text(`${num(b, dec)}${b == null ? '' : unit}`, x + 5, y + 30);
      const d = delta(a, b, upGood, dec, unit); doc.setFontSize(12); doc.setTextColor(...d.c); doc.text(d.t, x + 5, y + 39);
      doc.setFont('helvetica', 'normal'); doc.setTextColor(...INK);
    };
    box(M, 'Escore postural', sA.score, sB.score, ' pts', true, false);
    box(M + 62, 'Peso efetivo da cabeça', sA.headKg, sB.headKg, ' kg', false, true);
    box(M + 124, 'Ângulo craniovertebral', sA.cva, sB.cva, '°', true, true);
    y = 104;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text('Evolução por região', M, y); doc.setFont('helvetica', 'normal'); y += 6;
    for (const [k, n] of Object.entries(REG)) {
      const a = sA.regs[k], b = sB.regs[k];
      doc.setFontSize(9.5); doc.text(n, M, y + 3);
      doc.setFillColor(231, 228, 223); doc.rect(M + 48, y, 80, 2.2, 'F'); doc.rect(M + 48, y + 3.4, 80, 2.2, 'F');
      const cc = v => v >= 85 ? SC[0] : v >= 70 ? SC[1] : v >= 50 ? SC[2] : SC[3];
      if (a != null) { doc.setFillColor(...cc(a).map(c => Math.round(c + (255 - c) * 0.55))); doc.rect(M + 48, y, 80 * a / 100, 2.2, 'F'); }
      if (b != null) { doc.setFillColor(...cc(b)); doc.rect(M + 48, y + 3.4, 80 * b / 100, 2.2, 'F'); }
      doc.text(`${a ?? '-'}  >  ${b ?? '-'}`, M + 134, y + 4);
      const d = delta(a, b, true, false); doc.setTextColor(...d.c); doc.setFont('helvetica', 'bold'); doc.text(d.t, W - M, y + 4, {align: 'right'}); doc.setFont('helvetica', 'normal'); doc.setTextColor(...INK);
      y += 9;
    }
    doc.setFontSize(8); doc.setTextColor(...MU); doc.text('Barra clara: antes. Barra forte: depois.', M, y); doc.setTextColor(...INK); y += 8;
    // principais mudanças
    const ch = [];
    for (const v of VIEWS) { const mA = sA.res[v.id]?.M || [], mB = sB.res[v.id]?.M || [];
      for (const b of mB) { const a = mA.find(m => m.id === b.id); if (!a || b.id === 'peso') continue;
        const upGood = b.id === 'cva', d = b.val - a.val, better = upGood ? d > 0 : d < 0;
        if (Math.abs(d) >= 0.5 || a.s !== b.s) ch.push({v: v.name, l: b.label, a, b, d, better, w: Math.abs(a.s - b.s) * 10 + Math.abs(d)}); } }
    const imp = ch.filter(c => c.better).sort((p, q) => q.w - p.w).slice(0, 6), wor = ch.filter(c => !c.better).sort((p, q) => q.w - p.w).slice(0, 4);
    const list = (title, arr, col) => {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text(title, M, y); doc.setFont('helvetica', 'normal'); y += 6; doc.setFontSize(9.5);
      if (!arr.length) { doc.setTextColor(...MU); doc.text('Nenhuma mudança relevante.', M, y); doc.setTextColor(...INK); y += 7; return; }
      for (const c of arr) { doc.setFillColor(...col); doc.circle(M + 1.5, y - 1.2, 1.4, 'F');
        const t = doc.splitTextToSize(`${c.l}: ${f1(c.a.val)} > ${f1(c.b.val)} ${c.b.unit} (${SEVTXT[c.a.s]} > ${SEVTXT[c.b.s]}) · ${c.v}`, W - 2 * M - 6);
        doc.text(t, M + 5, y); y += 5 * t.length; }
      y += 3;
    };
    list('O que melhorou', imp, OK);
    list('Pontos de atenção', wor, BAD);
    if (B.notas) { doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text('Observações do profissional', M, y); y += 6; doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); const nt = doc.splitTextToSize(B.notas, W - 2 * M); doc.text(nt.slice(0, Math.max(1, Math.floor((276 - y) / 5))), M, y); }
    // páginas por vista
    for (const v of VIEWS) {
      if (!sA.res[v.id] && !sB.res[v.id]) continue;
      doc.addPage(); header('Reavaliação Postural · ' + pac.nome); footer();
      y = 32; doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.text(v.name, M, y); doc.setFont('helvetica', 'normal');
      const iw = 86, ih = 118; y += 4;
      const put = async (ev, pp, x, lbl) => {
        doc.setFontSize(9); doc.setTextColor(...MU); doc.text(lbl, x, y + 4); doc.setTextColor(...INK);
        const vd = ev.views[v.id]; if (!vd || !vd.img) { doc.text('Sem foto (ou arquivada)', x, y + 14); return; }
        const url = await renderAnnotated(v.id, vd, pp, 800, ev.ocultar !== false);
        let w = iw, h = iw * vd.h / vd.w; if (h > ih) { h = ih; w = ih * vd.w / vd.h; }
        doc.addImage(url, 'JPEG', x + (iw - w) / 2, y + 6, w, h);
      };
      await put(A, pA, M, `Antes · ${fmtDate(A.data)}`);
      await put(B, pB, M + iw + 10, `Depois · ${fmtDate(B.data)}`);
      y += ih + 14;
      doc.setFontSize(8.5); doc.setTextColor(...MU);
      doc.text('Medida', M, y); doc.text('Antes', 128, y, {align: 'right'}); doc.text('Depois', 162, y, {align: 'right'}); doc.text('Variação', W - M, y, {align: 'right'});
      doc.setTextColor(...INK); y += 2; doc.setDrawColor(210); doc.line(M, y, W - M, y); y += 4.5;
      const mA = sA.res[v.id]?.M || [], mB = sB.res[v.id]?.M || [], ids = [...new Set([...mA, ...mB].map(m => m.id))];
      for (const id of ids) {
        const a = mA.find(m => m.id === id), b = mB.find(m => m.id === id), r = a || b;
        if (y > 276) break;
        doc.setFontSize(8.5); doc.text(doc.splitTextToSize(r.label, 80)[0], M, y);
        doc.text(a ? `${f1(a.val)} ${a.unit}` : '-', 128, y, {align: 'right'});
        doc.text(b ? `${f1(b.val)} ${b.unit}` : '-', 162, y, {align: 'right'});
        const d = a && b ? delta(a.val, b.val, id === 'cva', true) : {t: '-', c: MU};
        doc.setTextColor(...d.c); doc.setFont('helvetica', 'bold'); doc.text(d.t, W - M, y, {align: 'right'}); doc.setFont('helvetica', 'normal'); doc.setTextColor(...INK);
        if (b) { doc.setFontSize(7); doc.setTextColor(...SC[b.s]); doc.text(SEVTXT[b.s], 165, y); doc.setTextColor(...INK); }
        y += 5.2;
      }
    }
    // método
    doc.addPage(); header('Reavaliação Postural · ' + pac.nome); footer(); y = 34;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text('Como ler esta comparação', M, y); y += 6; doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...MU);
    const txt = doc.splitTextToSize('Valores em verde indicam melhora em relação à avaliação anterior e valores em vermelho indicam piora. No ângulo craniovertebral (CVA), quanto maior, melhor; nas demais medidas, quanto menor o desvio, melhor. O peso efetivo da cabeça mostra a carga que a cabeça impõe à coluna cervical: quanto mais a cabeça se projeta para frente, maior a carga. Pequenas diferenças podem vir da posição do paciente ou da foto; por isso as fotos devem ser feitas sempre na mesma distância, altura da câmera e posição dos pés. Esta é uma triagem postural por fotogrametria e não substitui o exame clínico.', W - 2 * M);
    doc.text(txt, M, y); doc.setTextColor(...INK);
    await saveFile(`Reavaliacao_${safeName(pac.nome)}_${A.data}_x_${B.data}.pdf`, doc.output('blob'));
    log(`PDF de comparação gerado (${fmtDate(A.data)} x ${fmtDate(B.data)})`, pac.id);
    toast('PDF da reavaliação pronto.');
  } catch (e) { console.warn(e); toast('Não foi possível gerar o PDF: ' + (e.message || 'erro')); }
  btn.disabled = false; btn.textContent = 'Gerar PDF da reavaliação';
}

/* ---------- resultado ---------- */
async function screenResult() {
  const ev = state.ev, pac = pacOf(ev);
  const sum = summarize(ev, pac);
  const [cls, col] = scoreClass(sum.score);
  let prev = null;
  try { prev = (await S.list('ava')).filter(e => e.pacId === ev.pacId && e.id !== ev.id && e.data <= ev.data).sort((a, b) => b.data.localeCompare(a.data))[0] || null; } catch (e) {}
  const lats = ['latD', 'latE'].filter(k => sum.res[k]);
  const mass = headMass(pac), kg = sum.headKg;
  app.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:12px"><div><h1 style="margin:0">${esc(state.pac.nome)}</h1><span class="muted">Avaliação de ${esc(fmtDate(ev.data))}</span></div>
   <div class="row">${prev ? '<button class="btn" id="rCmp">Comparar com anterior</button>' : ''}<button class="btn" id="rEdit">Ajustar pontos</button><button class="btn" id="rSave">Salvar</button><button class="btn gold" id="rPlan">Plano de exercícios${ev.plano && ev.plano.itens && ev.plano.itens.length ? ' (' + ev.plano.itens.length + ')' : ''}</button><button class="btn pri" id="rPdf">Gerar PDF</button></div></div>
   <section class="hero">
    <div class="card"><h3>Escore postural</h3>${ring(sum.score, col)}<p style="text-align:center;margin:.4em 0 0;font-weight:700;color:${col}">${esc(cls)}</p>
     ${prev?.sum?.score != null && sum.score != null ? `<p class="small muted" style="text-align:center;margin:0">${delta(sum.score - prev.sum.score, ' pts', true)} em relação a ${esc(fmtDate(prev.data))}</p>` : ''}</div>
    <div class="card"><h3>Peso efetivo da cabeça</h3>${kg != null ? headFig(kg, mass) + `<p class="small muted" style="text-align:center;margin:.3em 0 0">Cabeça de ${f1(mass)} kg. ${lats.length === 2 ? `Direita ${f1(sum.res.latD.extra.kg)} kg · esquerda ${f1(sum.res.latE.extra.kg)} kg.` : ''}${prev?.sum?.headKg ? ` ${delta(kg - prev.sum.headKg, ' kg', false)} desde a última.` : ''}</p>` : '<p class="muted">Adicione uma foto lateral para calcular.</p>'}</div>
    <div class="card"><h3>Por região</h3>${Object.entries(REG).map(([k, n]) => { const v = sum.regs[k]; const c = scoreClass(v)[1]; return `<div style="margin:10px 0"><div class="row" style="justify-content:space-between"><span class="small">${n}</span><b class="small">${v ?? '–'}</b></div><div class="bar"><i style="width:${v ?? 0}%;background:${c}"></i></div></div>`; }).join('')}
     ${sum.cva != null ? `<p class="small" style="margin:12px 0 0">CVA médio <b>${f1(sum.cva)}°</b> (esperado ≥ 50°)</p>` : ''}</div>
   </section>
   ${findings(sum)}
   ${lats.length === 2 ? latCompare(sum) : ''}
   <div id="vr"></div>
   <section class="card" style="margin-top:16px"><label class="ck" style="margin:0"><input type="checkbox" id="anon" ${ev.ocultar !== false ? 'checked' : ''}> Ocultar o rosto do paciente nas imagens do relatório e do PDF (recomendado pela LGPD)</label></section>
   <section class="card" style="margin-top:16px"><h3>Observações do profissional</h3><label class="f"><span class="small">Aparecem no relatório PDF</span><textarea id="notas" rows="4">${esc(ev.notas)}</textarea></label></section>
   <p class="small muted" style="margin-top:14px">Triagem postural por fotogrametria. Os valores dependem da qualidade da foto e do posicionamento dos pontos, e não substituem o exame clínico. Peso efetivo da cabeça: modelo de Hansraj (2014) a partir da flexão equivalente (55° menos o CVA).</p>`;
  $('#notas').oninput = e => { ev.notas = e.target.value; state.dirty = true; };
  $('#rEdit').onclick = () => { state.view = VIEWS.find(v => ev.views[v.id])?.id || 'ant'; screenEval(); };
  $('#rSave').onclick = () => saveEval(true);
  if ($('#rCmp')) $('#rCmp').onclick = async () => { if (state.dirty) await saveEval(false); const all = (await S.list('ava')).filter(e => e.pacId === ev.pacId); screenCompare(state.pac, all, prev.id, ev.id); };
  $('#rPdf').onclick = () => makePdf(sum, prev);
  $('#rPlan').onclick = async () => { if (state.dirty) await saveEval(false); screenPlan(sum); };
  const vr = $('#vr'); let html = '';
  for (const v of VIEWS) if (sum.res[v.id]) html += `<section class="card" style="margin-top:16px"><h2>${v.name}</h2><div class="vres"><img id="im_${v.id}" alt="Foto ${v.name} com marcações"><div>${metricsTable(sum.res[v.id].M)}${sum.res[v.id].extra ? headBox(sum.res[v.id].extra) : ''}</div></div></section>`;
  vr.innerHTML = html;
  const paint = () => { for (const v of VIEWS) if (sum.res[v.id] && !ev.views[v.id].img) { const i = $('#im_' + v.id); if (i) i.replaceWith(Object.assign(document.createElement('p'), {className: 'note small', textContent: 'Foto arquivada no Google Drive. As medidas continuam disponíveis.'})); } else if (sum.res[v.id]) renderAnnotated(v.id, ev.views[v.id], pac, 720, ev.ocultar !== false).then(u => { const i = $('#im_' + v.id); if (i) i.src = u; }); };
  paint();
  $('#anon').onchange = e => { ev.ocultar = e.target.checked; state.dirty = true; paint(); };
  if (state.dirty) saveEval(false);
}
function delta(d, unit, upGood) { const good = upGood ? d > 0 : d < 0; const c = Math.abs(d) < 0.05 ? 'var(--mute)' : good ? 'var(--ok)' : 'var(--red)'; return `<b style="color:${c}">${d > 0 ? '+' : ''}${unit.includes('pts') ? f0(d) : f1(d)}${unit}</b>`; }
function ring(v, col) {
  const R = 80, C = 2 * Math.PI * R, off = C * (1 - (v ?? 0) / 100);
  return `<svg class="ring" viewBox="0 0 200 200" role="img" aria-label="Escore ${v ?? 'sem dados'} de 100"><circle cx="100" cy="100" r="${R}" fill="none" stroke="var(--soft)" stroke-width="16"/><circle cx="100" cy="100" r="96" fill="none" stroke="#39D9F2" stroke-opacity=".35" stroke-width="1" stroke-dasharray="2 6"/>
   <circle class="v" cx="100" cy="100" r="${R}" fill="none" stroke="${col}" stroke-width="16" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${off}" transform="rotate(-90 100 100)"/>
   <text x="100" y="108" text-anchor="middle" font-size="52" font-weight="700" fill="currentColor">${v ?? '–'}</text><text x="100" y="134" text-anchor="middle" font-size="14" fill="currentColor" opacity=".6">de 100</text></svg>`;
}
function headFig(kg, mass) {
  const fac = kg / mass, ang = Math.min(60, Math.max(0, (fac - 1) / 4.45 * 60)), c = fac < 1.6 ? 'var(--ok)' : fac < 2.6 ? 'var(--amb)' : fac < 3.6 ? 'var(--org)' : 'var(--red)';
  const k = 0.5, px = 70, py = 190, ix = px - 105 * k, iy = py - 300 * k, iw = 225 * k, ih = 309 * k;
  const ex0 = ix + 138 * k, ey0 = iy + 108 * k, a = ang / DEG, ex = px + (ex0 - px) * Math.cos(a) - (ey0 - py) * Math.sin(a), ey = py + (ex0 - px) * Math.sin(a) + (ey0 - py) * Math.cos(a);
  return `<svg class="headfig" viewBox="0 0 300 200" role="img" aria-label="Peso efetivo da cabeça ${f1(kg)} quilos">
   <line x1="${px}" y1="196" x2="${px}" y2="10" stroke="#39D9F2" stroke-dasharray="5 5" stroke-width="1.5"/>
   <g transform="rotate(${ang} ${px} ${py})"><image href="boneco_cabeca.png" x="${ix}" y="${iy}" width="${iw}" height="${ih}"/></g>
   <circle cx="${ex}" cy="${ey}" r="4" fill="var(--red)" stroke="#fff" stroke-width="1.5"/>
   <path d="M${ex} ${Math.max(6, ey - 70)} v${Math.min(52, ey - 18)}" stroke="${c}" stroke-width="4" marker-end="url(#ah)"/>
   <defs><marker id="ah" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 L10 5 L0 10z" fill="${c}"/></marker></defs>
   <text x="292" y="92" text-anchor="end" font-size="46" font-weight="700" fill="${c}">${f1(kg)}</text><text x="292" y="118" text-anchor="end" font-size="16" fill="currentColor">kg na cervical</text>
   <text x="292" y="142" text-anchor="end" font-size="14" fill="currentColor" opacity=".65">${f1(fac)}× o peso da cabeça</text></svg>`;
}
function findings(sum) {
  const all = []; for (const v of VIEWS) if (sum.res[v.id]) for (const m of sum.res[v.id].M) if (m.s >= 2 && m.id !== 'peso') all.push({...m, vn: VBY[v.id].name});
  all.sort((a, b) => b.s - a.s);
  if (!all.length) return `<section class="card" style="margin-top:16px"><h3>Principais achados</h3><p class="muted" style="margin:0">Nenhum desvio moderado ou acentuado encontrado.</p></section>`;
  return `<section class="card" style="margin-top:16px"><h3>Principais achados</h3><ul style="margin:0;padding-left:18px">${all.slice(0, 8).map(m => `<li><span class="sev s${m.s}">${SEVTXT[m.s]}</span> ${esc(m.label)}: ${f1(m.val)} ${esc(m.unit)}, ${esc(m.txt.toLowerCase())} <span class="small muted">(${esc(m.vn)})</span></li>`).join('')}</ul></section>`;
}
function latCompare(sum) {
  const d = sum.res.latD, e = sum.res.latE;
  const rows = d.M.map(m => { const o = e.M.find(x => x.id === m.id); return `<tr><td>${esc(m.label)}</td><td class="n">${f1(m.val)} ${esc(m.unit)}</td><td class="n">${o ? f1(o.val) + ' ' + esc(o.unit) : '–'}</td><td class="n">${o ? f1(Math.abs(m.val - o.val)) : '–'}</td></tr>`; }).join('');
  return `<section class="card" style="margin-top:16px"><h3>Comparação lateral direita × esquerda</h3><p class="small muted" style="margin-top:0">Diferenças grandes entre os lados sugerem rotação de tronco ou pelve, ou diferença no posicionamento da foto.</p>
   <div class="scroll"><table><thead><tr><th>Medida</th><th style="text-align:right">Direita</th><th style="text-align:right">Esquerda</th><th style="text-align:right">Diferença</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}
let saving = false;
async function saveEval(manual) {
  if (saving) return; saving = true;
  const ev = state.ev, pac = pacOf(ev), sum = summarize(ev, pac);
  const doc = {t: 'ava', id: ev.id, pacId: ev.pacId, data: ev.data, altura: ev.altura, peso: ev.peso, notas: ev.notas || '', ocultar: ev.ocultar !== false, views: {},
    ...(ev.arquivadoEm ? {arquivadoEm: ev.arquivadoEm} : {}),
    sum: {score: sum.score, regs: sum.regs, headKg: sum.headKg != null ? Math.round(sum.headKg * 10) / 10 : null, cva: sum.cva != null ? Math.round(sum.cva * 10) / 10 : null}};
  try {
    for (const v of VIEWS) {
      const vd = ev.views[v.id]; if (!vd) { await S.del('img_' + ev.id + '_' + v.id).catch(() => {}); continue; }
      doc.views[v.id] = {w: vd.w, h: vd.h, face: vd.face || 0, auto: !!vd.auto, pts: vd.pts, ...(vd.arquivada ? {arquivada: true} : {})};
      if (!vd.saved && vd.img) { const small = await compress(vd.img); await S.set('img_' + ev.id + '_' + v.id, {t: 'img', d: small}); vd.saved = true; }
    }
    await S.set('ava_' + ev.id, doc);
    log('Avaliação de ' + fmtDate(ev.data) + ' salva', ev.pacId);
    state.dirty = false; if (manual) toast('Avaliação salva.');
  } catch (e) { console.warn(e); toast('Não foi possível salvar: ' + (e.message || e.code || 'erro')); }
  saving = false;
}

/* ---------- PDF ---------- */
const imgCache = {};
async function imgData(url) {
  if (imgCache[url]) return imgCache[url];
  try { const rr = await fetch(url); if (!rr.ok) return null; const b = await rr.blob(); imgCache[url] = await new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsDataURL(b); }); return imgCache[url]; } catch (e) { return null; }
}
let jsp = null;
function loadJsPdf() {
  if (window.jspdf) return Promise.resolve(window.jspdf);
  if (jsp) return jsp;
  jsp = new Promise((ok, ko) => { const s = document.createElement('script'); s.src = 'lib/jspdf.umd.min.js'; s.onload = () => ok(window.jspdf); s.onerror = () => { jsp = null; ko(new Error('falha ao carregar gerador de PDF')); }; document.head.appendChild(s); });
  return jsp;
}
async function makePdf(sum, prev) {
  const btn = $('#rPdf'); btn.disabled = true; btn.textContent = 'Gerando…';
  try {
    const {jsPDF} = await loadJsPdf();
    const ev = state.ev, pac = pacOf(ev), P = state.pac;
    const doc = new jsPDF({unit: 'mm', format: 'a4'});
    const RD = [193, 18, 31], INK = [15, 47, 59], MU = [90, 111, 120];
    const SC = [[63, 127, 79], [183, 121, 31], [212, 84, 26], [193, 18, 31]];
    const W = 210, M = 14;
    const {header, footer} = pdfFrame(doc);
    const seloM = null;
    // página 1
    header('Avaliação Postural'); footer();
    if (seloM) doc.addImage(seloM, 'PNG', W - 92, 196, 80, 80);
    let y = 34;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.text(P.nome, M, y);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(...MU);
    doc.text(`Avaliação de ${fmtDate(ev.data)}  ·  ${ev.altura} cm${ev.peso ? '  ·  ' + ev.peso + ' kg' : ''}${P.nasc ? '  ·  ' + idade(P.nasc) + ' anos' : ''}`, M, y + 6);
    doc.setTextColor(...INK);
    y = 48;
    const [cls] = scoreClass(sum.score), sc = sum.score ?? 0, scc = sc >= 85 ? SC[0] : sc >= 70 ? SC[1] : sc >= 50 ? SC[2] : SC[3];
    doc.setDrawColor(220); doc.roundedRect(M, y, 58, 52, 3, 3);
    doc.setFontSize(10); doc.setTextColor(...MU); doc.text('Escore postural', M + 5, y + 8);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(36); doc.setTextColor(...scc); doc.text(String(sum.score ?? '-'), M + 5, y + 30);
    doc.setFontSize(11); doc.text(cls, M + 5, y + 39);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...MU);
    if (prev?.sum?.score != null && sum.score != null) doc.text(`${sum.score - prev.sum.score >= 0 ? '+' : ''}${sum.score - prev.sum.score} pts desde ${fmtDate(prev.data)}`, M + 5, y + 46);
    doc.setTextColor(...INK);
    doc.roundedRect(M + 62, y, 58, 52, 3, 3);
    doc.setFontSize(10); doc.setTextColor(...MU); doc.text('Peso efetivo da cabeça', M + 67, y + 8);
    if (sum.headKg != null) {
      const fac = sum.headKg / headMass(pac);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(32); doc.setTextColor(...(fac < 1.6 ? SC[0] : fac < 2.6 ? SC[1] : fac < 3.6 ? SC[2] : SC[3])); doc.text(f1(sum.headKg) + ' kg', M + 67, y + 29);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...MU);
      doc.text(`${f1(fac)}x o peso da cabeça (${f1(headMass(pac))} kg)`, M + 67, y + 37);
      doc.text(`CVA médio ${f1(sum.cva)}° (esperado ≥ 50°)`, M + 67, y + 43);
    } else { doc.setFontSize(9); doc.text('Sem foto lateral', M + 67, y + 26); }
    doc.setTextColor(...INK);
    doc.roundedRect(M + 124, y, 58, 52, 3, 3);
    doc.setFontSize(10); doc.setTextColor(...MU); doc.text('Por região', M + 129, y + 8); doc.setTextColor(...INK);
    let ry = y + 15;
    for (const [k, n] of Object.entries(REG)) {
      const v = sum.regs[k]; doc.setFontSize(8.5); doc.text(n, M + 129, ry); doc.text(v == null ? '-' : String(v), M + 177, ry, {align: 'right'});
      doc.setFillColor(231, 228, 223); doc.rect(M + 129, ry + 1.5, 48, 2.2, 'F');
      if (v != null) { const c = v >= 85 ? SC[0] : v >= 70 ? SC[1] : v >= 50 ? SC[2] : SC[3]; doc.setFillColor(...c); doc.rect(M + 129, ry + 1.5, 48 * v / 100, 2.2, 'F'); }
      ry += 9.5;
    }
    y = 110;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text('Principais achados', M, y); doc.setFont('helvetica', 'normal');
    y += 6;
    const fl = []; for (const v of VIEWS) if (sum.res[v.id]) for (const m of sum.res[v.id].M) if (m.s >= 1 && m.id !== 'peso') fl.push({...m, vn: VBY[v.id].name});
    fl.sort((a, b) => b.s - a.s);
    doc.setFontSize(9.5);
    if (!fl.length) { doc.text('Nenhum desvio relevante encontrado.', M, y); y += 6; }
    for (const m of fl.slice(0, 12)) {
      doc.setFillColor(...SC[m.s]); doc.circle(M + 1.5, y - 1.2, 1.4, 'F');
      const t = doc.splitTextToSize(`${m.label}: ${f1(m.val)} ${m.unit}, ${m.txt.toLowerCase()} (${m.vn}) · ${SEVTXT[m.s]}`, W - 2 * M - 6);
      doc.text(t, M + 5, y); y += 5 * t.length;
    }
    y += 4;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text('O que significa o peso da cabeça?', M, y); y += 6;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
    const ex = doc.splitTextToSize('Em posição neutra, a cabeça pesa cerca de 7% do peso do corpo. Quando ela se projeta para frente, a musculatura do pescoço e a coluna cervical passam a sustentar uma carga muitas vezes maior, como se a cabeça pesasse mais. Essa sobrecarga contínua está associada a tensão muscular, dor no pescoço e nos ombros, dores de cabeça e desgaste das articulações. Reduzir a anteriorização da cabeça diminui essa carga.', W - 2 * M);
    doc.text(ex, M, y); y += 5 * ex.length + 4;
    if (ev.notas) { doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text('Observações do profissional', M, y); y += 6; doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); const nt = doc.splitTextToSize(ev.notas, W - 2 * M); doc.text(nt.slice(0, 14), M, y); }
    // páginas por vista (duas por página)
    const vs = VIEWS.filter(v => sum.res[v.id]);
    for (let i = 0; i < vs.length; i++) {
      if (i % 2 === 0) { doc.addPage(); header('Avaliação Postural · ' + P.nome); footer(); }
      const v = vs[i], top = i % 2 === 0 ? 28 : 158, vd = ev.views[v.id];
      const ih = 116, iw = Math.min(70, ih * vd.w / vd.h);
      if (vd.img) { const url = await renderAnnotated(v.id, vd, pac, 900, ev.ocultar !== false); doc.addImage(url, 'JPEG', M, top, iw, iw * vd.h / vd.w > ih ? ih : iw * vd.h / vd.w); }
      else { doc.setFontSize(9); doc.setTextColor(...MU); doc.text(doc.splitTextToSize('Foto arquivada no Google Drive da clínica.', iw), M, top + 10); doc.setTextColor(...INK); }
      const tx = M + iw + 6, tw = W - M - tx;
      doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.text(v.name, tx, top + 5);
      let ty = top + 12; doc.setFontSize(8.5);
      for (const m of sum.res[v.id].M) {
        doc.setFont('helvetica', 'normal'); doc.setTextColor(...INK);
        const lt = doc.splitTextToSize(m.label, tw - 30); doc.text(lt, tx, ty);
        doc.setFont('helvetica', 'bold'); doc.text(`${f1(m.val)} ${m.unit}`, tx + tw, ty, {align: 'right'});
        doc.setFont('helvetica', 'normal'); doc.setTextColor(...SC[m.s]);
        const st = doc.splitTextToSize(`${SEVTXT[m.s]} · ${m.txt}`, tw); doc.text(st, tx, ty + 4 * lt.length);
        ty += 4 * lt.length + 4 * st.length + 2.5;
      }
      doc.setTextColor(...INK);
      const e = sum.res[v.id].extra;
      if (e) { doc.setFontSize(8); doc.setTextColor(...MU); const t = doc.splitTextToSize(`Carga cervical: Hansraj ${f1(e.kg)} kg · Kapandji ${f1(e.kap)} kg · torque em C7 ${f1(e.torque)} N·m`, tw); doc.text(t, tx, ty + 2); doc.setTextColor(...INK); }
    }
    // comparação lateral + disclaimer
    doc.addPage(); header('Avaliação Postural · ' + P.nome); footer(); y = 32;
    if (sum.res.latD && sum.res.latE) {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text('Comparação lateral direita x esquerda', M, y); y += 7; doc.setFontSize(9);
      doc.setTextColor(...MU); doc.text('Medida', M, y); doc.text('Direita', 140, y, {align: 'right'}); doc.text('Esquerda', 168, y, {align: 'right'}); doc.text('Diferença', W - M, y, {align: 'right'}); doc.setTextColor(...INK); y += 5;
      doc.setFont('helvetica', 'normal');
      for (const m of sum.res.latD.M) { const o = sum.res.latE.M.find(x => x.id === m.id); doc.text(m.label, M, y); doc.text(`${f1(m.val)} ${m.unit}`, 140, y, {align: 'right'}); doc.text(o ? `${f1(o.val)} ${o.unit}` : '-', 168, y, {align: 'right'}); doc.text(o ? f1(Math.abs(m.val - o.val)) : '-', W - M, y, {align: 'right'}); doc.setDrawColor(230); doc.line(M, y + 1.8, W - M, y + 1.8); y += 6.5; }
      y += 6;
    }
    if (prev?.sum) {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.text(`Evolução desde ${fmtDate(prev.data)}`, M, y); y += 7; doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
      const rowsP = [['Escore postural', prev.sum.score, sum.score, ' pts'], ['Peso efetivo da cabeça', prev.sum.headKg, sum.headKg, ' kg'], ['CVA médio', prev.sum.cva, sum.cva, '°']];
      for (const [n, a, b, u] of rowsP) if (a != null && b != null) { doc.text(n, M, y); doc.text(`${f1(a)}${u}  >  ${f1(b)}${u}`, W - M, y, {align: 'right'}); y += 6; }
      y += 6;
    }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text('Método', M, y); y += 6; doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...MU);
    const meth = doc.splitTextToSize('Fotogrametria em quatro vistas com marcação assistida por inteligência artificial e ajuste manual pelo profissional. Escala obtida pela altura do paciente. Ângulo craniovertebral (CVA) entre a horizontal que passa por C7 e a linha C7 ao trago; valores abaixo de 50° indicam anteriorização da cabeça. Peso efetivo da cabeça pelo modelo de Hansraj (2014), usando como flexão equivalente a diferença entre 55° e o CVA; massa da cabeça estimada em 6,9% do peso corporal. Escore de 0 a 100 ponderado por região. Esta é uma triagem postural e não substitui o exame clínico.', W - 2 * M);
    doc.text(meth, M, y); doc.setTextColor(...INK);
    if (ev.plano && ev.plano.itens && ev.plano.itens.length) await drawPlanPages(doc, header, footer, ev, P, sum);
    const blob = doc.output('blob'), fname = `Avaliacao_Postural_${safeName(P.nome)}_${ev.data}.pdf`;
    if (await saveFile(fname, blob)) { toast('PDF pronto.'); log('Relatório PDF gerado (' + fmtDate(ev.data) + ')', ev.pacId); }
  } catch (e) { console.warn(e); toast('Não foi possível gerar o PDF: ' + (e.message || 'erro')); }
  btn.disabled = false; btn.textContent = 'Gerar PDF';
}

/* ================= PostureLab: marca, clínica e cadastro ================= */
function brandBlock() { return `<div style="text-align:center;margin:0 auto 18px"><img src="mark_grafite.png" alt="" style="height:64px"><div class="wm" style="color:var(--ink);margin-top:12px;font-size:20px">POSTURE<i>LAB</i></div><div class="small muted" style="margin-top:4px">Tecnologia aplicada à postura humana</div><div class="small" style="margin-top:6px;color:var(--gold);font-weight:600">Versão de teste</div></div>`; }
const hexRgb = h => { const m = String(h || '#123b4a').replace('#', ''); return [0, 2, 4].map(i => parseInt(m.slice(i, i + 2), 16) || 0); };
const lum = h => { const [r, g, b] = hexRgb(h).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * r + .7152 * g + .0722 * b; };
const PALETA = [['#123b4a', 'Azul petróleo PostureLab'], ['#2d2f35', 'Grafite'], ['#719372', 'Verde sálvia'], ['#0f766e', 'Verde-azulado'], ['#1e3a8a', 'Azul'], ['#8e1b22', 'Vinho'], ['#6d28d9', 'Roxo'], ['#b45309', 'Terracota'], ['#be185d', 'Rosa']];
function applyClin() {
  const d = S.clin || {};
  CLINICA = {razao: (d.fat && d.fat.razao) || d.razao || d.fantasia || '', cnpj: (d.fat && d.fat.doc) || d.doc || '', end: d.end || '', fone: d.whats || d.fone || '', site: d.site || '', nome: d.fantasia || ''};
  if (!CFG.enc && d.responsavel) CFG.enc = d.responsavel + (d.email ? ` (${d.email})` : '');
  if (!CFG.encContato && (d.whats || d.fone)) CFG.encContato = `WhatsApp ${d.whats || d.fone} ou na recepção da clínica`;
  const n = $('#clName'); if (n) n.textContent = d.fantasia || 'versão de teste';
  const f = $('#foot'); if (f) f.textContent = `Dados pessoais e de saúde tratados por ${CLINICA.razao || CLINICA.nome} conforme a LGPD, com acesso restrito à equipe autorizada. PostureLab · versão de teste.`;
}
// moldura do PDF com a cor e a logo da clínica
function pdfFrame(doc) {
  const W = 210, M = 14, d = S.clin || {}, cor = hexRgb(d.cor || '#123b4a'), dark = lum(d.cor || '#123b4a') < .45;
  const INK = [15, 47, 59], MU = [90, 111, 120];
  const header = t => {
    doc.setFillColor(...cor); doc.rect(0, 0, W, 22, 'F');
    doc.setFillColor(33, 182, 168); doc.rect(0, 22, W, 0.9, 'F');
    if (d.logo && d.logoW) {
      const h = 14, w = Math.min(46, h * d.logoW / d.logoH), hh = w * d.logoH / d.logoW;
      doc.setFillColor(255, 255, 255); doc.roundedRect(M - 2, 4, w + 4, 14, 2, 2, 'F');
      try { doc.addImage(d.logo, 'PNG', M, 4 + (14 - hh) / 2, w, hh); } catch (e) {}
    } else { doc.setTextColor(...(dark ? [255, 255, 255] : INK)); doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.text(d.fantasia || 'Sua clínica', M, 13.5); }
    doc.setTextColor(...(dark ? [255, 255, 255] : INK)); doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.text(t, W - M, 13.5, {align: 'right'});
    doc.setTextColor(...INK);
  };
  const footer = () => {
    doc.setFontSize(7); doc.setTextColor(...MU);
    const l1 = [CLINICA.razao, CLINICA.cnpj && 'CNPJ/CPF ' + CLINICA.cnpj, CLINICA.fone, CLINICA.site].filter(Boolean).join(' · ');
    doc.text(l1, W / 2, 282, {align: 'center'});
    if (CLINICA.end) doc.text(CLINICA.end, W / 2, 285.5, {align: 'center'});
    doc.text('Documento confidencial com dados de saúde, tratados conforme a LGPD. Gerado com PostureLab.', W / 2, 290, {align: 'center'});
    doc.setTextColor(...INK);
  };
  return {header, footer};
}
function screenSignup() {
  document.body.classList.add('nologin');
  app.innerHTML = `<section class="card login">${brandBlock()}<h2 style="text-align:center">Criar conta da clínica</h2>
   <form id="sf" class="form" style="grid-template-columns:1fr">
    <label class="f">E-mail do responsável<input name="email" type="email" autocomplete="username" required></label>
    <label class="f">Senha (mínimo 10 caracteres)<input name="s1" type="password" minlength="10" autocomplete="new-password" required></label>
    <label class="f">Repita a senha<input name="s2" type="password" minlength="10" autocomplete="new-password" required></label>
    <button class="btn pri" type="submit">Criar conta</button>
    <button class="btn" type="button" id="sBack">Já tenho conta</button>
    <p class="small muted" id="sMsg" style="margin:0;text-align:center">Depois de criar a conta você preenche os dados da clínica e começa os 7 dias grátis.</p>
    <p class="small muted" style="margin:0;text-align:center">Privacidade e dados: <a href="mailto:${PRIV_EMAIL}">${PRIV_EMAIL}</a></p></form></section>`;
  $('#sBack').onclick = () => screenLogin();
  $('#sf').onsubmit = async e => {
    e.preventDefault(); const fd = new FormData(e.target);
    if (fd.get('s1') !== fd.get('s2')) { $('#sMsg').textContent = 'As senhas não conferem.'; return; }
    $('#sMsg').textContent = 'Criando conta…';
    const r = await sb.auth.signUp({email: String(fd.get('email')).trim(), password: String(fd.get('s1')), options: {emailRedirectTo: SITE_URL}});
    if (r.error) { $('#sMsg').textContent = 'Não foi possível criar: ' + r.error.message; return; }
    if (r.data.session) return start();
    $('#sMsg').innerHTML = '<b>Quase lá!</b> Enviamos um link de confirmação para o seu e-mail. Abra o link e você volta para cá para cadastrar a clínica.';
  };
}
const fileToDataUrl = f => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsDataURL(f); });
async function prepLogo(file) {
  const img = await loadImg(await fileToDataUrl(file));
  const k = Math.min(1, 600 / img.width, 300 / img.height), c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return {logo: c.toDataURL('image/png'), logoW: c.width, logoH: c.height};
}
const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');
function addrHtml(p, a) {
  a = a || {}; const v = k => esc(a[k] || '');
  return `<fieldset class="lg" style="grid-column:1/-1"><legend>${p === 'c' ? 'Endereço da clínica' : 'Endereço de cobrança'}</legend><div class="form">
    <label class="f">CEP *<input name="${p}_cep" value="${v('cep')}" inputmode="numeric" placeholder="00000-000" maxlength="9" required></label>
    <label class="f" style="grid-column:span 2">Rua / logradouro *<input name="${p}_rua" value="${v('rua')}" required></label>
    <label class="f">Número *<input name="${p}_num" value="${v('num')}" required placeholder="ou S/N"></label>
    <label class="f">Complemento<input name="${p}_comp" value="${v('comp')}" placeholder="Sala, loja, bloco"></label>
    <label class="f">Bairro *<input name="${p}_bairro" value="${v('bairro')}" required></label>
    <label class="f">Cidade *<input name="${p}_cidade" value="${v('cidade')}" required></label>
    <label class="f">Estado *<select name="${p}_uf" required><option value="">Selecione</option>${UFS.map(u => `<option ${a.uf === u ? 'selected' : ''}>${u}</option>`).join('')}</select></label>
    <label class="f">País *<input name="${p}_pais" value="${esc(a.pais || 'Brasil')}" required></label></div>
    <p class="small muted" id="${p}_cepMsg" style="margin:0">Digite o CEP para preencher rua, bairro, cidade e estado automaticamente.</p></fieldset>`;
}
const addrTxt = a => !a ? '' : [[a.rua, a.num].filter(Boolean).join(', '), a.comp, a.bairro, [a.cidade, a.uf].filter(Boolean).join(' - '), a.cep && 'CEP ' + a.cep, a.pais && a.pais !== 'Brasil' ? a.pais : ''].filter(Boolean).join(', ');
function addrRead(p) { const f = $('#wf'), g = k => (f.elements[p + '_' + k] ? f.elements[p + '_' + k].value.trim() : ''); return {cep: g('cep'), rua: g('rua'), num: g('num'), comp: g('comp'), bairro: g('bairro'), cidade: g('cidade'), uf: g('uf'), pais: g('pais') || 'Brasil'}; }
function addrSetup(p) {
  const f = $('#wf'), cep = f.elements[p + '_cep'], msg = $('#' + p + '_cepMsg'); if (!cep) return;
  cep.oninput = async () => {
    const d = cep.value.replace(/\D/g, '').slice(0, 8); cep.value = d.length > 5 ? d.slice(0, 5) + '-' + d.slice(5) : d;
    if (d.length !== 8 || (f.elements[p + '_pais'].value || 'Brasil').toLowerCase() !== 'brasil') return;
    msg.textContent = 'Buscando o CEP…';
    try {
      const r = await (await fetch('https://viacep.com.br/ws/' + d + '/json/')).json();
      if (r.erro) { msg.textContent = 'CEP não encontrado. Confira o número ou preencha manualmente.'; return; }
      if (r.logradouro) f.elements[p + '_rua'].value = r.logradouro;
      if (r.bairro) f.elements[p + '_bairro'].value = r.bairro;
      f.elements[p + '_cidade'].value = r.localidade || ''; f.elements[p + '_uf'].value = r.uf || '';
      msg.textContent = 'Endereço encontrado. Confira e preencha o número.'; f.elements[p + '_num'].focus();
    } catch (e) { msg.textContent = 'Não foi possível consultar o CEP agora. Preencha manualmente.'; }
  };
}
const WSTEPS = ['Clínica', 'Faturamento', 'Personalização', 'Equipe', 'Termos e plano'];
function screenOnboarding() { document.body.classList.add('nologin'); wizard({cor: '#123b4a', plano: 'mensal', equipe: [], email: S.me || ''}, false); }
async function screenCfg() {
  if (S.papel !== 'admin') { app.innerHTML = '<section class="card"><h2>Dados da clínica</h2><p class="muted">Só o administrador da clínica pode alterar estes dados.</p></section>'; return; }
  wizard(JSON.parse(JSON.stringify(S.clin || {})), true);
}
const TERMOS_VERSAO = '1.0';
// registro dos aceites no servidor: data, hora e usuário são gravados pelo banco, não pelo navegador
async function registrarAceites(cid, tipos) { try { const r = await sb.from('aceites').insert(tipos.map(tipo => ({clinica_id: cid, tipo, versao: TERMOS_VERSAO}))); if (r.error) console.warn('aceites', r.error.message); } catch (e) { console.warn(e); } }
function wizard(d, edit) {
  let step = 0; d.fat = d.fat || {}; d.equipe = d.equipe || [];
  const v = k => esc(d[k] || ''), fv = k => esc(d.fat[k] || '');
  const draw = async () => {
    const nav = WSTEPS.map((n, i) => `<span class="${i === step ? 'on' : i < step || edit ? 'ok' : ''}" ${edit ? `data-s="${i}" style="cursor:pointer"` : ''}>${i + 1}. ${n}</span>`).join('');
    let body = '';
    if (step === 0) body = `<h2>Dados da clínica</h2><p class="muted small">Aparecem no cabeçalho e no rodapé dos relatórios.</p><div class="form">
      <label class="f">Nome da clínica *<input name="fantasia" value="${v('fantasia')}" required></label>
      <label class="f">Profissional responsável *<input name="responsavel" value="${v('responsavel')}" required></label>
      <label class="f">Registro profissional<input name="registro" value="${v('registro')}" placeholder="Ex.: CREFITO, ABQ"></label>
      <label class="f">WhatsApp *<input name="whats" value="${v('whats')}" inputmode="tel" required></label>
      <label class="f">Telefone fixo<input name="fone" value="${v('fone')}" inputmode="tel"></label>
      <label class="f">E-mail de contato<input name="email" type="email" value="${v('email')}"></label>
      ${addrHtml('c', d.endc)}
      <label class="f">Site<input name="site" value="${v('site')}"></label>
      <label class="f">Instagram<input name="insta" value="${v('insta')}"></label></div>`;
    if (step === 1) body = `<h2>Dados de faturamento</h2><p class="muted small">Usados para a cobrança e a nota fiscal. Nesta versão de teste nenhuma cobrança é feita.</p><div class="form">
      <label class="f" style="grid-column:1/-1">Razão social ou nome completo *<input name="f_razao" value="${fv('razao')}" required></label>
      <label class="f">CNPJ ou CPF *<input name="f_doc" value="${fv('doc')}" inputmode="numeric" required></label>
      <label class="f">Inscrição municipal<input name="f_im" value="${fv('im')}"></label>
      <label class="ck" style="grid-column:1/-1"><input type="checkbox" id="fSame" ${d.fat.mesmo !== false ? 'checked' : ''}> O endereço de cobrança é o mesmo da clínica</label>
      <div id="fAddr" style="grid-column:1/-1;${d.fat.mesmo !== false ? 'display:none' : ''}">${addrHtml('b', d.fat.endc)}</div>
      <label class="f">E-mail financeiro (recebe boletos e notas) *<input name="f_email" type="email" value="${fv('email') || v('email')}" required></label>
      <label class="f">Responsável financeiro<input name="f_resp" value="${fv('resp')}"></label></div>`;
    if (step === 2) body = `<h2>Personalização</h2><p class="muted small">A logo e a cor entram nos relatórios e no plano de exercícios. A roupa dos avatares muda para a cor escolhida.</p>
      <div class="prev"><div><label class="f">Logo da clínica (PNG ou SVG, de preferência com fundo transparente)<input type="file" id="wLogo" accept="image/png,image/svg+xml,image/jpeg"></label>
       <label class="ck small" style="margin-top:8px"><input type="checkbox" id="wLogoOk" ${d.logoAut ? 'checked' : ''}> Declaro que a clínica é titular desta logo ou tem autorização para usá-la. O PostureLab usa a logo apenas nos relatórios e planos da própria clínica e não a divulga sem autorização por escrito.</label>
       <p class="small" style="margin:14px 0 6px;font-weight:600">Cor principal</p><div class="sw" id="wSw">${PALETA.map(([c, n]) => `<button type="button" title="${n}" aria-label="${n}" data-c="${c}" aria-pressed="${(d.cor || '').toLowerCase() === c}" style="background:${c}"></button>`).join('')}</div>
       <label class="f" style="margin-top:10px;max-width:220px">Ou a cor exata da marca<input type="color" id="wCor" value="${esc(d.cor || '#123b4a')}" style="padding:2px;height:44px"></label>
       <p class="small muted" id="wCorNote"></p>
       <div class="prevrep" style="margin-top:10px"><div class="ph" id="wPh"><span id="wPl"></span><span>Avaliação Postural</span></div><div class="pl"></div><div class="pb">Prévia do cabeçalho do relatório em PDF</div></div></div>
       <div><canvas id="wAv" role="img" aria-label="Prévia do avatar na cor da clínica" width="360" height="270" style="width:100%;border-radius:10px;border:1px solid var(--line);background:#fff"></canvas><p class="small muted" style="text-align:center;margin:4px 0 0">Avatar na cor da clínica</p></div></div>`;
    if (step === 3) body = `<h2>Equipe</h2><p class="muted small">Cada profissional entra com o próprio e-mail. Depois de adicionado aqui, ele cria a conta com esse mesmo e-mail e já vê os pacientes da clínica.</p>
      <div class="list" id="wEq"></div>
      <div class="form" style="margin-top:12px"><label class="f">Nome<input id="eN"></label><label class="f">E-mail<input id="eE" type="email"></label>
       <label class="f">Papel<select id="eP"><option value="profissional">Profissional</option><option value="admin">Administrador</option></select></label>
       <div style="display:flex;align-items:flex-end"><button class="btn" type="button" id="eAdd">Adicionar</button></div></div>`;
    if (step === 4) body = `<h2>Termos e plano</h2>
      <div class="grid2"><button type="button" class="item" data-p="mensal" style="${d.plano === 'mensal' ? 'border-color:var(--gold);box-shadow:0 0 0 2px var(--gold) inset' : ''}"><span><b>Mensal</b><span class="small muted">R$ 99 por mês por clínica</span></span></button>
       <button type="button" class="item" data-p="anual" style="${d.plano === 'anual' ? 'border-color:var(--gold);box-shadow:0 0 0 2px var(--gold) inset' : ''}"><span><b>Anual · 2 meses grátis</b><span class="small muted">R$ 990 por ano (equivale a R$ 82,50 por mês)</span></span></button></div>
      <fieldset class="lg" style="margin-top:14px"><legend>Aceite</legend>
       <label class="ck"><input type="checkbox" id="t1" ${d.aceite ? 'checked' : ''}> Li e aceito os Termos de Uso do PostureLab.</label>
       <label class="ck"><input type="checkbox" id="t2" ${d.aceite ? 'checked' : ''}> Li e aceito a Política de Privacidade.</label>
       <label class="ck"><input type="checkbox" id="t3" ${d.aceite ? 'checked' : ''}> Aceito o Contrato de Tratamento de Dados: a clínica é a controladora dos dados dos pacientes e o PostureLab atua como operador.</label></fieldset>
      <p class="note small" style="margin-top:12px">${edit && d.teste_ate ? `Teste grátis até <b>${esc(fmtDate(d.teste_ate))}</b>.` : 'O teste grátis de 7 dias começa agora. Nesta versão de teste o pagamento não está ativado.'} Os textos completos dos termos serão elaborados com o advogado.</p>`;
    app.innerHTML = `<section class="card wiz"><div class="row" style="justify-content:space-between;margin-bottom:8px"><span class="wm" style="color:var(--ink)">POSTURE<i>LAB</i></span>${edit ? '<span class="small muted">Dados da clínica</span>' : '<span class="small muted">Cadastro da clínica</span>'}</div>
      <div class="steps">${nav}</div><form id="wf" novalidate>${body}</form>
      <div class="row" style="justify-content:space-between;margin-top:18px">${step ? '<button class="btn" id="wBack">Voltar</button>' : (edit ? '' : '<button class="btn" id="wOut">Sair</button>')}
       <span class="row">${edit ? '<button class="btn pri" id="wSave">Salvar alterações</button>' : ''}${step < 4 ? '<button class="btn ' + (edit ? '' : 'pri') + '" id="wNext">Continuar</button>' : (edit ? '' : '<button class="btn gold" id="wFim">Concluir e começar o teste</button>')}</span></div>
      <p class="status" id="wMsg"></p></section>`;
    for (const s of app.querySelectorAll('.steps span[data-s]')) s.onclick = () => { if (collect()) { step = +s.dataset.s; draw(); } };
    if ($('#wOut')) $('#wOut').onclick = async () => { await sb.auth.signOut(); screenLogin(); };
    if ($('#wBack')) $('#wBack').onclick = () => { collect(true); step--; draw(); };
    if ($('#wNext')) $('#wNext').onclick = () => { if (collect()) { step++; draw(); } };
    if ($('#wSave')) $('#wSave').onclick = async () => { if (!collect()) return; try { await S.saveClin(d); if (d.logo && d.logoAut) registrarAceites(S.cl, ['uso_logo']); toast('Dados da clínica salvos.'); } catch (e) { $('#wMsg').textContent = 'Não foi possível salvar: ' + e.message; } };
    if ($('#wFim')) $('#wFim').onclick = finish;
    if (step === 0) addrSetup('c');
    if (step === 1) { addrSetup('b'); $('#fSame').onchange = e => { $('#fAddr').style.display = e.target.checked ? 'none' : ''; }; }
    if (step === 2) setupStyle();
    if (step === 3) drawEq();
    if (step === 4) for (const b of app.querySelectorAll('[data-p]')) b.onclick = () => { d.plano = b.dataset.p; draw(); };
  };
  const collect = loose => {
    const f = $('#wf'); if (!f) return true;
    for (const el of f.querySelectorAll('input[name]')) { if (/^[cb]_/.test(el.name)) continue; if (el.name.startsWith('f_')) d.fat[el.name.slice(2)] = el.value.trim(); else d[el.name] = el.value.trim(); }
    if (f.elements.c_cep) { d.endc = addrRead('c'); d.end = addrTxt(d.endc); }
    if ($('#fSame')) { d.fat.mesmo = $('#fSame').checked; if (d.fat.mesmo) { d.fat.endc = d.endc; } else if (f.elements.b_cep) { d.fat.endc = addrRead('b'); } d.fat.end = addrTxt(d.fat.endc); }
    if (loose) return true;
    if ($('#wLogoOk') && d.logo && !d.logoAut) { $('#wMsg').textContent = 'Confirme a autorização de uso da logo, ou remova a logo.'; return false; }
    const bad = [...f.querySelectorAll('input[required],select[required]')].find(el => !el.value.trim() && el.offsetParent !== null);
    const cepBad = [...f.querySelectorAll('input[name$="_cep"]')].find(el => el.offsetParent !== null && (f.elements[el.name.replace('_cep', '_pais')].value || 'Brasil').toLowerCase() === 'brasil' && el.value.replace(/\D/g, '').length !== 8);
    if (!bad && cepBad) { $('#wMsg').textContent = 'CEP inválido: use 8 dígitos.'; cepBad.focus(); return false; }
    if (bad) { $('#wMsg').textContent = 'Preencha os campos com *.'; bad.focus(); return false; }
    if (f.elements.f_doc && ![11, 14].includes(f.elements.f_doc.value.replace(/\D/g, '').length)) { $('#wMsg').textContent = 'CNPJ ou CPF inválido: use 14 dígitos (CNPJ) ou 11 dígitos (CPF).'; f.elements.f_doc.focus(); return false; }
    $('#wMsg').textContent = ''; return true;
  };
  const setupStyle = () => {
    const paint = async () => {
      const ph = $('#wPh'), dark = lum(d.cor) < .45; ph.style.background = d.cor; ph.style.color = dark ? '#fff' : '#0f2f3b';
      $('#wPl').innerHTML = d.logo ? `<span style="background:#fff;border-radius:6px;padding:3px 6px;display:inline-flex"><img src="${d.logo}" alt="logo"></span>` : esc(d.fantasia || 'Sua clínica');
      $('#wCorNote').textContent = avatarColor(d.cor) !== d.cor.toLowerCase() ? 'Cor muito clara para a roupa dos avatares: usamos um tom mais escuro dela.' : '';
      for (const b of app.querySelectorAll('#wSw button')) b.setAttribute('aria-pressed', b.dataset.c === d.cor.toLowerCase());
      const c = $('#wAv'), x = c.getContext('2d'); const im = await recolored('peitoral', 'm', d.cor);
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); const k = Math.min(c.width / im.width, c.height / im.height); x.drawImage(im, (c.width - im.width * k) / 2, (c.height - im.height * k) / 2, im.width * k, im.height * k);
    };
    for (const b of app.querySelectorAll('#wSw button')) b.onclick = () => { d.cor = b.dataset.c; $('#wCor').value = d.cor; paint(); };
    $('#wCor').oninput = e => { d.cor = e.target.value.toLowerCase(); paint(); };
    $('#wLogoOk').onchange = e => { d.logoAut = e.target.checked ? {em: new Date().toISOString(), por: S.me, versao: TERMOS_VERSAO} : null; };
    $('#wLogo').onchange = async e => { const f = e.target.files[0]; if (!f) return; if (f.size > 2 * 1048576) { toast('Logo acima de 2 MB.'); return; } Object.assign(d, await prepLogo(f)); paint(); };
    paint();
  };
  const drawEq = async () => {
    let rows = d.equipe;
    if (edit) { try { rows = S.ok(await sb.from('membros').select('email,nome,papel').eq('clinica_id', S.cl)); } catch (e) { rows = []; } }
    $('#wEq').innerHTML = rows.length ? rows.map(m => `<div class="item" style="cursor:default"><span style="flex:1"><b>${esc(m.nome || m.email)}</b><span class="small muted">${esc(m.email)} · ${m.papel === 'admin' ? 'Administrador' : 'Profissional'}</span></span>${m.email !== S.me ? `<button class="btn red" type="button" data-rm="${esc(m.email)}">Remover</button>` : '<span class="pill">você</span>'}</div>`).join('') : '<p class="muted small">Só você por enquanto. Adicione os outros profissionais, se houver.</p>';
    for (const b of app.querySelectorAll('[data-rm]')) b.onclick = async () => { if (edit) { await sb.from('membros').delete().eq('clinica_id', S.cl).eq('email', b.dataset.rm); } else d.equipe = d.equipe.filter(m => m.email !== b.dataset.rm); drawEq(); };
    $('#eAdd').onclick = async () => {
      const m = {nome: $('#eN').value.trim(), email: $('#eE').value.trim().toLowerCase(), papel: $('#eP').value};
      if (!/^\S+@\S+\.\S+$/.test(m.email)) { toast('E-mail inválido.'); return; }
      if (edit) { const r = await sb.from('membros').insert({clinica_id: S.cl, ...m}); if (r.error) { toast('Não foi possível adicionar: ' + r.error.message); return; } }
      else d.equipe.push(m);
      $('#eN').value = ''; $('#eE').value = ''; drawEq();
    };
  };
  const finish = async () => {
    if (!$('#t1').checked || !$('#t2').checked || !$('#t3').checked) { $('#wMsg').textContent = 'Marque os três aceites para continuar.'; return; }
    d.aceite = {em: new Date().toISOString(), versao: TERMOS_VERSAO, por: S.me};
    const t = new Date(); t.setDate(t.getDate() + 7); d.teste_ate = t.toISOString().slice(0, 10); d.criado = today();
    const equipe = d.equipe; delete d.equipe;
    $('#wFim').disabled = true; $('#wMsg').textContent = 'Criando a clínica…';
    const r = await sb.rpc('criar_clinica', {d});
    if (r.error) { $('#wMsg').textContent = 'Não foi possível criar: ' + r.error.message; $('#wFim').disabled = false; d.equipe = equipe; return; }
    for (const m of equipe) await sb.from('membros').insert({clinica_id: r.data, ...m});
    await registrarAceites(r.data, ['termos_uso', 'politica_privacidade', 'contrato_dados', ...(d.logo && d.logoAut ? ['uso_logo'] : [])]);
    toast('Clínica criada. Bom teste!'); start();
  };
  draw();
}

/* ================= avatares na cor da clínica ================= */
const AV_IMG = {retracao: 1, peitoral: 1, remada: 1, ponte: 1};
const rgb2hsv = (r, g, b) => { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; let h = 0; if (d) { h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; if (h < 0) h += 360; } return [h, mx ? d / mx : 0, mx]; };
const hsv2rgb = (h, s, v) => { const c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c; const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]; return [(r + m) * 255, (g + m) * 255, (b + m) * 255]; };
function avatarColor(hex) {
  const [r, g, b] = hexRgb(hex); let [h, s, v] = rgb2hsv(r, g, b);
  if (v > .72 && s > .15) v = .55; if (s < .15 && v > .6) { v = .35; }
  if (s > .85) s = .78;
  const o = hsv2rgb(h, s, v).map(x => Math.round(x).toString(16).padStart(2, '0')).join('');
  return ('#' + o).toLowerCase() === hex.toLowerCase() ? hex.toLowerCase() : '#' + o;
}
const avCache = {};
async function recolored(key, sex, hex) {
  const ck = key + sex + hex; if (avCache[ck]) return avCache[ck];
  const img = await loadImg(`ex/${key}_${sex}.jpg`);
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0);
  const id = x.getImageData(0, 0, c.width, c.height), p = id.data, n = p.length / 4, mask = new Float32Array(n), hsv = new Float32Array(n * 3);
  let vs = 0, vn = 0;
  for (let i = 0; i < n; i++) { const [h, s, v] = rgb2hsv(p[i * 4], p[i * 4 + 1], p[i * 4 + 2]); hsv[i * 3] = h; hsv[i * 3 + 1] = s; hsv[i * 3 + 2] = v; if (h > 190 && h < 260 && s > .24 && v < .79) { mask[i] = 1; vs += v; vn++; } }
  const W = c.width, sm = new Float32Array(n);
  for (let yy = 1; yy < c.height - 1; yy++) for (let xx = 1; xx < W - 1; xx++) { const i = yy * W + xx; sm[i] = (mask[i] * 4 + mask[i - 1] + mask[i + 1] + mask[i - W] + mask[i + W]) / 8; }
  const vm = vn ? vs / vn : .3, [tr, tg, tb] = hexRgb(avatarColor(hex)), [th, ts, tv] = rgb2hsv(tr, tg, tb);
  for (let i = 0; i < n; i++) { const m = sm[i]; if (m <= 0) continue; const v = Math.min(1, hsv[i * 3 + 2] * tv / vm); const [r, g, b] = hsv2rgb(th, ts, v); p[i * 4] = p[i * 4] * (1 - m) + r * m; p[i * 4 + 1] = p[i * 4 + 1] * (1 - m) + g * m; p[i * 4 + 2] = p[i * 4 + 2] * (1 - m) + b * m; }
  x.putImageData(id, 0, 0); avCache[ck] = c; return c;
}
function placeholder(name) {
  const c = document.createElement('canvas'); c.width = 400; c.height = 300; const x = c.getContext('2d');
  x.fillStyle = '#f4f5f7'; x.fillRect(0, 0, 400, 300); x.strokeStyle = '#dfe3e8'; x.strokeRect(1, 1, 398, 298);
  x.fillStyle = '#c6cdd6'; x.beginPath(); x.arc(200, 105, 22, 0, 7); x.fill(); x.fillRect(182, 135, 36, 70);
  x.fillStyle = '#8b95a3'; x.font = '600 17px Inter, Arial'; x.textAlign = 'center'; x.fillText('Ilustração em produção', 200, 245);
  return c;
}
async function exCanvas(ex, sex) {
  if (ex.foto) return loadImg(ex.foto);
  if (ex.img && AV_IMG[ex.img]) { try { return await recolored(ex.img, sex === 'F' ? 'f' : 'm', (S.clin.cor || '#123b4a').toLowerCase()); } catch (e) {} }
  return placeholder(ex.nome);
}

/* ================= biblioteca de exercícios ================= */
const GRP = {cab: 'Cabeça anteriorizada', ret: 'Retificação da lordose cervical', incl: 'Inclinação lateral da cabeça', prot: 'Ombros protrusos', elev: 'Ombro elevado de um lado', cif: 'Hipercifose torácica', tronco: 'Desvio lateral do tronco', antev: 'Anteversão pélvica / hiperlordose', retrov: 'Retroversão pélvica / retificação lombar', obl: 'Quadril elevado de um lado', valgo: 'Joelho valgo', varo: 'Joelho varo', recurv: 'Hiperextensão de joelho', pe: 'Pé pronado / calcâneo valgo'};
const REGIAO = {cab: 'Cervical', ret: 'Cervical', incl: 'Cervical', prot: 'Ombros', elev: 'Ombros', cif: 'Tronco', tronco: 'Tronco', antev: 'Pelve', retrov: 'Pelve', obl: 'Pelve', valgo: 'Membros inferiores', varo: 'Membros inferiores', recurv: 'Membros inferiores', pe: 'Membros inferiores'};
const EXL = [
 ['e01', 'cab', 'Retração cervical', 'Olhe à frente e deslize o queixo para trás até a orelha ficar alinhada sobre o ombro, sem inclinar a cabeça. Segure e solte.', '10 repetições · segure 5 s', '2 a 3x ao dia', 'Não deve provocar dor ou formigamento no braço.', 'retracao'],
 ['e02', 'cab', 'Flexão crânio-cervical deitado', 'Deitado de barriga para cima, joelhos dobrados. Faça um leve "sim" com a cabeça, encostando a nuca no apoio, sem tirar a cabeça do chão.', '10 repetições · segure 10 s', '1x ao dia', 'Movimento pequeno, sem força na frente do pescoço.'],
 ['e03', 'cab', 'Alongamento suboccipital', 'Sentado, faça a retração do queixo e leve levemente o queixo em direção ao peito, com as mãos apoiando atrás da cabeça, sem puxar forte.', '3 x 30 s', '1x ao dia', 'Sem pressão excessiva das mãos.'],
 ['e04', 'ret', 'Extensão cervical com retração', 'Faça a retração do queixo e, mantendo, olhe devagar para cima até onde for confortável. Volte ao centro.', '8 a 10 repetições', '2x ao dia', 'Evite se houver tontura ou dor que irradia para o braço.'],
 ['e05', 'ret', 'Toalha enrolada sob a cervical', 'Deitado de barriga para cima, com uma toalha enrolada fina sob a curva do pescoço. Respire relaxado.', '5 a 10 min', '1x ao dia', 'Pare se houver desconforto.'],
 ['e06', 'prot', 'Alongamento de peitoral no batente', 'Apoie o antebraço no batente da porta, cotovelo na altura do ombro. Dê um passo à frente até sentir alongar o peito.', '3 x 30 s cada lado', '1x ao dia', 'Reduza a altura do braço se incomodar o ombro.', 'peitoral'],
 ['e07', 'prot', 'Remada com elástico', 'Elástico preso à frente. Puxe os cotovelos para trás aproximando as escápulas, sem subir os ombros.', '3 x 12 a 15', '3x por semana', 'Mantenha o pescoço relaxado.', 'remada'],
 ['e08', 'prot', 'Abertura com elástico', 'Segure o elástico à frente na altura do peito e abra os braços para os lados, juntando as escápulas.', '3 x 12 a 15', '3x por semana', 'Não arqueie a lombar.'],
 ['e09', 'prot', 'Y-T-W deitado de bruços', 'Deitado de bruços, testa apoiada. Eleve os braços formando as letras Y, T e W, com polegares para cima.', '2 x 8 de cada letra', '3x por semana', 'Movimento lento, sem elevar a cabeça.'],
 ['e10', 'cif', 'Extensão torácica no rolo', 'Rolo de espuma atravessado no meio das costas, mãos apoiando a cabeça. Estenda sobre o rolo e volte, mudando a altura do rolo.', '2 x 10, em 3 alturas', '3x por semana', 'Não use na lombar; evite em osteoporose sem liberação.'],
 ['e11', 'cif', 'Rotação torácica (livro aberto)', 'Deitado de lado, joelhos dobrados a 90°. Abra o braço de cima para trás acompanhando com o olhar.', '10 repetições cada lado', '1x ao dia', 'Joelhos ficam juntos no chão.'],
 ['e12', 'cif', 'Gato e camelo', 'Em quatro apoios, arredonde e depois afunde as costas devagar, com foco no meio das costas.', '10 repetições lentas', '1x ao dia', 'Amplitude sem dor.'],
 ['e13', 'cif', 'Extensão de tronco de bruços', 'De bruços, braços ao lado do corpo. Eleve levemente o peito e os braços, juntando as escápulas, olhando para o chão.', '3 x 8 · segure 3 s', '3x por semana', 'Não eleve a cabeça além da linha do tronco.'],
 ['e14', 'elev', 'Alongamento de trapézio superior', 'Sentado, segure o assento com a mão do lado elevado. Incline a cabeça para o lado oposto, orelha em direção ao ombro.', '3 x 30 s do lado elevado', '1x ao dia', 'Sem forçar com a mão na cabeça.'],
 ['e15', 'elev', 'Depressão escapular', 'Sentado com as mãos no assento, empurre para baixo afastando os ombros das orelhas, sem dobrar os cotovelos.', '3 x 10 · segure 5 s', '1x ao dia', 'Movimento curto e controlado.'],
 ['e16', 'elev', 'Alongamento do elevador da escápula', 'Gire a cabeça 45° para o lado oposto e olhe para a axila, com leve ajuda da mão.', '3 x 30 s do lado elevado', '1x ao dia', 'Sem dor irradiada.'],
 ['e17', 'incl', 'Alongamento dos escalenos', 'Mão no peito do lado a alongar, incline a cabeça para o lado oposto e olhe levemente para cima.', '3 x 30 s', '1x ao dia', 'Pare se houver formigamento no braço.'],
 ['e18', 'incl', 'Correção no espelho', 'Em frente ao espelho, alinhe a cabeça no centro e mantenha, primeiro olhando e depois de olhos fechados.', '5 x 20 s', 'ao longo do dia', ''],
 ['e19', 'antev', 'Ponte de glúteo', 'Deitado, joelhos dobrados. Eleve o quadril contraindo os glúteos, sem arquear a lombar.', '3 x 12 · segure 2 s', '3x por semana', 'A força vem do glúteo, não da lombar.', 'ponte'],
 ['e20', 'antev', 'Retroversão pélvica deitado', 'Deitado com joelhos dobrados, encoste a lombar no chão girando a pelve para trás. Solte devagar.', '2 x 12', '1x ao dia', ''],
 ['e21', 'antev', 'Alongamento de flexores do quadril', 'Ajoelhado com uma perna à frente, contraia o glúteo de trás e leve o quadril à frente, sem arquear a lombar.', '3 x 30 s cada lado', '1x ao dia', 'Use almofada sob o joelho.'],
 ['e22', 'antev', 'Prancha frontal', 'Apoio nos antebraços e pontas dos pés (ou joelhos), corpo alinhado, abdômen firme.', '3 x 20 a 40 s', '3x por semana', 'Não deixe o quadril cair; comece nos joelhos.'],
 ['e23', 'antev', 'Dead bug', 'Deitado, braços para cima e quadris e joelhos a 90°. Estenda braço e perna opostos mantendo a lombar no chão.', '3 x 8 cada lado', '3x por semana', 'A lombar não descola do chão.'],
 ['e24', 'retrov', 'Alongamento de isquiotibiais', 'Deitado, eleve a perna esticada com a ajuda de uma faixa ou toalha até sentir alongar atrás da coxa.', '3 x 30 s cada perna', '1x ao dia', 'Sem dor ou formigamento irradiado.'],
 ['e25', 'retrov', 'Anteversão pélvica em quatro apoios', 'Em quatro apoios, afunde suavemente a lombar levando o cóccix para cima, e volte ao neutro.', '2 x 12', '1x ao dia', 'Amplitude confortável.'],
 ['e26', 'retrov', 'Extensão lombar de bruços (meia esfinge)', 'Deitado de bruços, apoie os antebraços e eleve o tronco, deixando o quadril no chão.', '3 x 30 s', '1x ao dia', 'Evite se houver dor ao estender a coluna.'],
 ['e27', 'obl', 'Alongamento do quadrado lombar', 'Em pé, cruze a perna do lado elevado por trás e incline o tronco para o lado oposto com o braço acima da cabeça.', '3 x 30 s', '1x ao dia', 'Avaliar diferença real de comprimento das pernas antes.'],
 ['e28', 'obl', 'Abdução de quadril deitado de lado', 'Deitado de lado, perna de baixo dobrada. Eleve a perna de cima esticada, levemente para trás, sem girar o quadril.', '3 x 12 cada lado', '3x por semana', ''],
 ['e29', 'obl', 'Elevação da pelve em degrau', 'Em pé sobre um degrau com uma perna, baixe e eleve o lado livre da pelve, sem dobrar o joelho.', '2 x 12 cada lado', '3x por semana', 'Segure em um apoio.'],
 ['e30', 'valgo', 'Concha com elástico', 'Deitado de lado, joelhos dobrados, elástico acima dos joelhos. Abra o joelho de cima mantendo os pés juntos.', '3 x 15 cada lado', '3x por semana', 'Não gire o quadril para trás.'],
 ['e31', 'valgo', 'Agachamento com elástico nos joelhos', 'Elástico acima dos joelhos, agache empurrando os joelhos para fora, alinhados com o segundo dedo.', '3 x 10', '3x por semana', 'Amplitude sem dor; use uma cadeira como referência.'],
 ['e32', 'valgo', 'Caminhada lateral com elástico', 'Elástico nos tornozelos ou acima dos joelhos, semiagachado, dê passos laterais mantendo a tensão.', '3 x 10 passos para cada lado', '3x por semana', ''],
 ['e33', 'varo', 'Adutores com bola', 'Deitado com joelhos dobrados e uma bola entre os joelhos. Aperte a bola e solte.', '3 x 12 · segure 3 s', '3x por semana', ''],
 ['e34', 'varo', 'Alongamento do trato iliotibial', 'Em pé, cruze a perna a alongar por trás e incline o tronco para o lado oposto.', '3 x 30 s cada lado', '1x ao dia', ''],
 ['e35', 'recurv', 'Ponte com uma perna', 'Deitado com um joelho dobrado e a outra perna estendida no ar, eleve o quadril.', '3 x 8 cada lado', '3x por semana', 'Mantenha a pelve nivelada.'],
 ['e36', 'recurv', 'Apoio em uma perna com joelho destravado', 'Fique em uma perna com o joelho levemente dobrado, sem travar para trás.', '3 x 30 s cada perna', '1x ao dia', 'Segure em um apoio no início.'],
 ['e37', 'pe', 'Exercício do pé curto', 'Sentado, pé apoiado. Encurte o pé puxando a base do dedão em direção ao calcanhar, sem dobrar os dedos.', '3 x 10 · segure 5 s', '1x ao dia', ''],
 ['e38', 'pe', 'Elevação de calcanhar com bola', 'Em pé, uma bola pequena entre os tornozelos. Suba na ponta dos pés apertando a bola.', '3 x 12', '3x por semana', 'Segure em um apoio.'],
 ['e39', 'pe', 'Pegar toalha com os dedos', 'Sentado, puxe uma toalha no chão em sua direção usando só os dedos do pé.', '3 x 1 min', '1x ao dia', ''],
 ['e40', 'tronco', 'Inclinação lateral com bastão', 'Em pé, bastão acima da cabeça, incline o tronco para o lado oposto ao encurtamento.', '3 x 30 s', '1x ao dia', ''],
 ['e41', 'tronco', 'Prancha lateral', 'Apoio no antebraço e na lateral dos pés (ou joelhos), corpo alinhado.', '3 x 15 a 30 s cada lado', '3x por semana', 'Comece com os joelhos apoiados.'],
 ['e42', 'tronco', 'Bird dog (quatro apoios)', 'Em quatro apoios, estenda braço e perna opostos mantendo o tronco estável.', '3 x 8 cada lado', '3x por semana', 'Não gire a pelve.']
].map(([id, g, nome, como, dose, freq, cuidado, img]) => ({id, g, nome, como, dose, freq, cuidado, img: img || null}));
let EXC = [];
async function loadExc() { try { EXC = await S.list('exc'); } catch (e) { EXC = []; } }
const allEx = () => [...EXL, ...EXC];
const exById = id => allEx().find(e => e.id === id);
function achados(sum) {
  const g = new Set();
  for (const vid in sum.res) for (const m of sum.res[vid].M) {
    if (m.s < 1) continue; const t = m.txt || '';
    if (m.id === 'cva' || m.id === 'fhp') g.add('cab');
    else if (m.id === 'cabIncl' || m.id === 'cabDesv') g.add('incl');
    else if (m.id === 'omIncl') g.add('elev');
    else if (m.id === 'omAnt' && /anterior/i.test(t)) g.add('prot');
    else if (m.id === 'troIncl' && /frente/i.test(t)) g.add('cif');
    else if (m.id === 'troDesv') g.add('tronco');
    else if (m.id === 'pelIncl' || m.id === 'pelDesv') g.add('obl');
    else if (m.id === 'pelPrumo') g.add(/anterior/i.test(t) ? 'antev' : 'retrov');
    else if (/^jo[DE]$/.test(m.id)) g.add(/valgo/i.test(t) ? 'valgo' : 'varo');
    else if (m.id === 'joSag' && /hiper/i.test(t)) g.add('recurv');
    else if (/^ca[DE]$/.test(m.id) && /valgo/i.test(t)) g.add('pe');
  }
  return [...g];
}
function sugestao(sum) {
  const ORD = ['cab', 'prot', 'cif', 'antev', 'retrov', 'ret', 'elev', 'incl', 'tronco', 'obl', 'valgo', 'varo', 'recurv', 'pe'];
  const gs = achados(sum).sort((a, b) => ORD.indexOf(a) - ORD.indexOf(b)), out = [];
  for (const g of gs) for (const e of EXL.filter(e => e.g === g).sort((x, y) => (y.img ? 1 : 0) - (x.img ? 1 : 0)).slice(0, 2)) if (out.length < 8) out.push({id: e.id, dose: e.dose, freq: e.freq, origem: 's'});
  return out;
}
function exModal(onSave) {
  layer.innerHTML = `<div class="modal"><div class="card" style="max-width:560px"><h2>Novo exercício da clínica</h2><form id="xf" class="form" style="grid-template-columns:1fr 1fr">
   <label class="f" style="grid-column:1/-1">Nome *<input name="nome" required></label>
   <label class="f" style="grid-column:1/-1">Achado relacionado<select name="g">${Object.entries(GRP).map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join('')}</select></label>
   <label class="f" style="grid-column:1/-1">Como fazer *<textarea name="como" rows="3" required></textarea></label>
   <label class="f">Séries / tempo<input name="dose" placeholder="3 x 12"></label><label class="f">Frequência<input name="freq" placeholder="3x por semana"></label>
   <label class="f" style="grid-column:1/-1">Cuidado<input name="cuidado"></label>
   <label class="f" style="grid-column:1/-1">Foto ou ilustração (opcional)<input name="foto" type="file" accept="image/*"></label></form>
   <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" id="xNo">Cancelar</button><button class="btn pri" id="xOk">Salvar na biblioteca</button></div></div></div>`;
  $('#xNo').onclick = () => { layer.innerHTML = ''; };
  $('#xOk').onclick = async () => {
    const f = $('#xf'), fd = new FormData(f); if (!fd.get('nome').trim() || !fd.get('como').trim()) { toast('Preencha nome e como fazer.'); return; }
    const e = {t: 'exc', id: 'c_' + uid(), nome: fd.get('nome').trim(), g: fd.get('g'), como: fd.get('como').trim(), dose: fd.get('dose').trim(), freq: fd.get('freq').trim(), cuidado: fd.get('cuidado').trim(), img: null, proprio: true};
    const file = f.foto.files[0]; if (file) { const c = await fileToCanvas(file, 700); e.foto = c.toDataURL('image/jpeg', .82); }
    try { await S.set('exc_' + e.id, e); EXC.push(e); layer.innerHTML = ''; toast('Exercício salvo na biblioteca da clínica.'); onSave && onSave(e); } catch (er) { toast('Não foi possível salvar: ' + er.message); }
  };
}
async function screenPlan(sum) {
  await loadExc();
  const ev = state.ev, pac = state.pac;
  if (!ev.plano || !ev.plano.itens) ev.plano = {itens: sugestao(sum), gerado: new Date().toISOString()};
  let sex = ev.plano.sexo || (pac.sexo === 'F' ? 'F' : 'M'), filt = 'Todos';
  const gs = achados(sum);
  const draw = async () => {
    const it = ev.plano.itens;
    app.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:12px"><div><h1 style="margin:0">Plano de exercícios</h1><span class="muted">${esc(pac.nome)} · avaliação de ${esc(fmtDate(ev.data))}</span></div>
     <div class="row"><button class="btn" id="pBack">Voltar ao resultado</button><button class="btn" id="pSave">Salvar plano</button><button class="btn pri" id="pPdf">PDF do plano</button></div></div>
     <div class="chips" style="margin-bottom:12px">${gs.length ? gs.map(g => `<span class="pill">${esc(GRP[g])}</span>`).join('') : '<span class="muted small">Nenhum achado relevante: adicione exercícios pela biblioteca.</span>'}</div>
     <div class="plan"><section><div class="row" style="justify-content:space-between;margin-bottom:8px"><span class="small muted">${it.length} exercício(s). Use ↑ ↓ para ordenar e ✕ para remover deste paciente.</span>
       <label class="f" style="flex-direction:row;display:flex;align-items:center;gap:8px"><span class="small">Avatar</span><select id="pSex" style="min-height:36px"><option value="M" ${sex === 'M' ? 'selected' : ''}>Masculino</option><option value="F" ${sex === 'F' ? 'selected' : ''}>Feminino</option></select></label></div>
      <div class="list" id="pItems">${it.map((p, i) => { const e = exById(p.id); if (!e) return ''; return `<div class="exi"><canvas data-i="${i}" width="220" height="164"></canvas><div class="tx"><div class="nm">${esc(e.nome)}</div><div class="small muted">${esc(GRP[e.g] || '')} · <span class="tg ${p.origem === 's' ? 's' : 'a'}">${p.origem === 's' ? 'Sugerido pela análise' : 'Adicionado pelo profissional'}</span></div>
        <div class="dz"><input data-k="dose" data-i="${i}" value="${esc(p.dose)}" aria-label="Séries ou tempo"><input data-k="freq" data-i="${i}" value="${esc(p.freq)}" aria-label="Frequência"></div></div>
        <div class="ctl"><button data-up="${i}" title="Subir" ${i ? '' : 'disabled'}>↑</button><button data-dn="${i}" title="Descer" ${i < it.length - 1 ? '' : 'disabled'}>↓</button><button class="x" data-rm="${i}" title="Remover">✕</button></div></div>`; }).join('') || '<p class="muted">Nenhum exercício no plano.</p>'}</div></section>
      <aside class="card"><h3>Biblioteca de exercícios</h3><input id="pQ" type="search" placeholder="Buscar exercício…" style="width:100%;min-height:40px;border:1px solid var(--line);border-radius:10px;padding:6px 10px;background:var(--bg)">
       <div class="chips" style="margin:10px 0">${['Todos', 'Cervical', 'Ombros', 'Tronco', 'Pelve', 'Membros inferiores', 'Da clínica'].map(f => `<button class="chip" data-f="${f}" aria-pressed="${f === filt}">${f}</button>`).join('')}</div>
       <div class="lib" id="pLib"></div><button class="btn" id="pNew" style="width:100%;margin-top:12px">+ Criar exercício da clínica</button></aside></div>`;
    for (const cv of app.querySelectorAll('#pItems canvas')) { const p = it[+cv.dataset.i], e = exById(p.id); exCanvas(e, sex).then(im => { const x = cv.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, cv.width, cv.height); const k = Math.min(cv.width / im.width, cv.height / im.height); x.drawImage(im, (cv.width - im.width * k) / 2, (cv.height - im.height * k) / 2, im.width * k, im.height * k); }); }
    for (const inp of app.querySelectorAll('#pItems input')) inp.oninput = () => { it[+inp.dataset.i][inp.dataset.k] = inp.value; state.dirty = true; };
    for (const b of app.querySelectorAll('[data-up]')) b.onclick = () => { const i = +b.dataset.up; [it[i - 1], it[i]] = [it[i], it[i - 1]]; state.dirty = true; draw(); };
    for (const b of app.querySelectorAll('[data-dn]')) b.onclick = () => { const i = +b.dataset.dn; [it[i + 1], it[i]] = [it[i], it[i + 1]]; state.dirty = true; draw(); };
    for (const b of app.querySelectorAll('[data-rm]')) b.onclick = () => { it.splice(+b.dataset.rm, 1); state.dirty = true; draw(); };
    for (const b of app.querySelectorAll('[data-f]')) b.onclick = () => { filt = b.dataset.f; draw(); };
    $('#pSex').onchange = e => { sex = e.target.value; ev.plano.sexo = sex; state.dirty = true; draw(); };
    const lib = () => { const q = $('#pQ').value.trim().toLowerCase(); const ls = allEx().filter(e => (filt === 'Todos' || (filt === 'Da clínica' ? e.proprio : REGIAO[e.g] === filt)) && (!q || e.nome.toLowerCase().includes(q) || (GRP[e.g] || '').toLowerCase().includes(q)));
      $('#pLib').innerHTML = ls.map(e => { const on = it.some(p => p.id === e.id); return `<div class="lb"><div><b>${esc(e.nome)}</b><span>${esc(GRP[e.g] || '')}${e.proprio ? ' · da clínica' : ''}${e.img || e.foto ? '' : ' · sem ilustração'}</span></div><button class="btn" style="min-height:34px;padding:4px 10px" data-add="${esc(e.id)}" ${on ? 'disabled' : ''}>${on ? 'No plano' : '+ Adicionar'}</button></div>`; }).join('') || '<p class="muted small">Nada encontrado.</p>';
      for (const b of app.querySelectorAll('[data-add]')) b.onclick = () => { const e = exById(b.dataset.add); it.push({id: e.id, dose: e.dose, freq: e.freq, origem: 'a'}); state.dirty = true; draw(); }; };
    $('#pQ').oninput = lib; lib();
    $('#pNew').onclick = () => exModal(e => { it.push({id: e.id, dose: e.dose, freq: e.freq, origem: 'a'}); state.dirty = true; draw(); });
    $('#pBack').onclick = async () => { if (state.dirty) await saveEval(false); screenResult(); };
    $('#pSave').onclick = () => saveEval(true);
    $('#pPdf').onclick = () => makePlanPdf(sum);
  };
  draw();
}
async function drawPlanPages(doc, header, footer, ev, P, sum) {
  const W = 210, M = 14, INK = [15, 47, 59], MU = [90, 111, 120], GD = [23, 143, 132];
  const sex = ev.plano.sexo || (P.sexo === 'F' ? 'F' : 'M');
  await loadExc();
  const itens = ev.plano.itens.map(p => ({p, e: exById(p.id)})).filter(x => x.e);
  let y = 0, n = 0;
  const newPage = () => {
    doc.addPage(); header('Plano de exercícios · ' + P.nome); footer(); y = 32;
    if (!n) { const gs = achados(sum); doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.text('Seus exercícios', M, y); doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...MU);
      doc.text(doc.splitTextToSize(`Avaliação de ${fmtDate(ev.data)}${gs.length ? ' · Achados trabalhados: ' + gs.map(g => GRP[g]).join(', ') : ''}`, W - 2 * M), M, y + 6); doc.setTextColor(...INK); y += 16; }
  };
  newPage();
  for (const {p, e} of itens) {
    const h = 50; if (y + h > 274) newPage();
    n++;
    doc.setDrawColor(223, 227, 232); doc.roundedRect(M, y, W - 2 * M, h - 4, 3, 3);
    doc.setFillColor(...GD); doc.rect(M, y + 5, 0.8, h - 14, 'F');
    try { const cv = await exCanvas(e, sex); const c = document.createElement('canvas'); c.width = 400; c.height = 300; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 400, 300); const k = Math.min(400 / cv.width, 300 / cv.height); x.drawImage(cv, (400 - cv.width * k) / 2, (300 - cv.height * k) / 2, cv.width * k, cv.height * k); doc.addImage(c.toDataURL('image/jpeg', .85), 'JPEG', M + 3, y + 3, 53, 39.75); } catch (er) {}
    const tx = M + 60, tw = W - M - tx - 4;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(12); doc.setTextColor(...GD); doc.text(String(n).padStart(2, '0'), tx, y + 8);
    doc.setFont('helvetica', 'bold'); doc.setTextColor(...INK); doc.text(e.nome, tx + 8, y + 8);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...MU); doc.text(GRP[e.g] || '', tx + 8, y + 12.5); doc.setTextColor(...INK);
    doc.setFontSize(9); const t = doc.splitTextToSize(e.como, tw); doc.text(t.slice(0, 4), tx, y + 18.5);
    let yy = y + 18.5 + 4 * Math.min(4, t.length) + 1.5;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); const dz = [p.dose, p.freq].filter(Boolean).join('  ·  '); doc.text(dz, tx, yy);
    if (e.cuidado) { doc.setFont('helvetica', 'normal'); doc.setTextColor(15, 111, 102); doc.text(doc.splitTextToSize('Cuidado: ' + e.cuidado, tw).slice(0, 2), tx, yy + 4.5); doc.setTextColor(...INK); }
    y += h;
  }
  if (y + 18 > 274) newPage();
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.text('Marque os dias que fez:', M, y + 6);
  for (let i = 0; i < 7; i++) { doc.setDrawColor(198, 205, 214); doc.roundedRect(M + 44 + i * 9, y + 1.5, 7, 7, 1.5, 1.5); doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(...MU); doc.text('STQQSSD'[i], M + 47.5 + i * 9, y + 6.2, {align: 'center'}); }
  doc.setTextColor(...MU); doc.setFontSize(8); doc.text('Plano aprovado pelo profissional responsável. Pare e avise a clínica se sentir dor.', M, y + 15); doc.setTextColor(...INK);
}
async function makePlanPdf(sum) {
  const btn = $('#pPdf'); btn.disabled = true; btn.textContent = 'Gerando…';
  try {
    if (state.dirty) await saveEval(false);
    const {jsPDF} = await loadJsPdf(); const doc = new jsPDF({unit: 'mm', format: 'a4'});
    const {header, footer} = pdfFrame(doc), ev = state.ev, P = state.pac;
    await drawPlanPages(doc, header, footer, ev, P, sum);
    doc.deletePage(1);
    const blob = doc.output('blob'), fname = `Plano_Exercicios_${safeName(P.nome)}_${ev.data}.pdf`;
    if (await saveFile(fname, blob)) { toast('PDF do plano pronto.'); log('Plano de exercícios gerado (' + fmtDate(ev.data) + ')', ev.pacId); }
  } catch (e) { console.warn(e); toast('Não foi possível gerar o PDF: ' + (e.message || 'erro')); }
  btn.disabled = false; btn.textContent = 'PDF do plano';
}
async function screenLib() {
  await loadExc(); let filt = 'Todos';
  const draw = () => {
    const ls = allEx().filter(e => filt === 'Todos' || (filt === 'Da clínica' ? e.proprio : REGIAO[e.g] === filt));
    app.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:12px"><div><h1 style="margin:0">Biblioteca de exercícios</h1><span class="muted">${EXL.length} exercícios do PostureLab e ${EXC.length} da clínica</span></div><button class="btn pri" id="lNew">+ Criar exercício da clínica</button></div>
     <div class="chips" style="margin-bottom:12px">${['Todos', 'Cervical', 'Ombros', 'Tronco', 'Pelve', 'Membros inferiores', 'Da clínica'].map(f => `<button class="chip" data-f="${f}" aria-pressed="${f === filt}">${f}</button>`).join('')}</div>
     <div class="list">${ls.map(e => `<div class="exi"><canvas data-id="${esc(e.id)}" width="220" height="164"></canvas><div class="tx"><div class="nm">${esc(e.nome)}</div><div class="small muted">${esc(GRP[e.g] || '')}${e.proprio ? ' · <span class="tg a">Da clínica</span>' : ''}</div><p class="small" style="margin:6px 0 0">${esc(e.como)}</p><p class="small muted" style="margin:4px 0 0">${esc([e.dose, e.freq].filter(Boolean).join(' · '))}${e.cuidado ? ' · Cuidado: ' + esc(e.cuidado) : ''}</p></div>${e.proprio ? `<div class="ctl"><button class="x" data-del="${esc(e.id)}" title="Excluir">✕</button></div>` : ''}</div>`).join('')}</div>`;
    for (const cv of app.querySelectorAll('canvas[data-id]')) exCanvas(exById(cv.dataset.id), 'M').then(im => { const x = cv.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, cv.width, cv.height); const k = Math.min(cv.width / im.width, cv.height / im.height); x.drawImage(im, (cv.width - im.width * k) / 2, (cv.height - im.height * k) / 2, im.width * k, im.height * k); });
    for (const b of app.querySelectorAll('[data-f]')) b.onclick = () => { filt = b.dataset.f; draw(); };
    for (const b of app.querySelectorAll('[data-del]')) b.onclick = async () => { if (!await confirmBox('Excluir este exercício da biblioteca da clínica?', 'Excluir')) return; await S.del('exc_' + b.dataset.del); EXC = EXC.filter(e => e.id !== b.dataset.del); draw(); };
    $('#lNew').onclick = () => exModal(() => draw());
  };
  draw();
}

/* ================= início ================= */
$('#navHome').onclick = () => screenHome();
$('#navNew').onclick = () => screenPatient(null);
$('#navLgpd').onclick = () => screenLgpd();
$('#navLib').onclick = () => screenLib();
$('#navCfg').onclick = () => screenCfg();
window.addEventListener('beforeunload', e => { if (state.dirty) { e.preventDefault(); } });
let started = false;
async function start() {
  const {data} = await sb.auth.getSession();
  if (!data.session) { started = false; return screenLogin(); }
  document.body.classList.remove('nologin');
  let ok = false;
  try { ok = await S.init(); } catch (e) { return screenLogin('Não foi possível conectar: ' + (e.message || e)); }
  if (!ok) return screenOnboarding();
  applyClin(); started = true; await loadCfg(); screenHome();
}
sb.auth.onAuthStateChange(ev => { if (ev === 'PASSWORD_RECOVERY') screenNewPassword(); });
if (/type=(invite|recovery)/.test(location.hash)) { setTimeout(() => sb.auth.getSession().then(r => r.data.session ? screenNewPassword() : screenLogin('Link expirado. Peça um novo convite.')), 600); }
else start();
$('#navOut').onclick = async () => { await sb.auth.signOut(); screenLogin('Você saiu.'); };
// saída automática por inatividade: aviso aos 30 minutos parados, saída 1 minuto depois se ninguém responder
(() => {
  const LIMITE = 30 * 60 * 1000, AVISO = 60 * 1000; let ultimo = Date.now(), avisando = false;
  const mexeu = () => { if (!avisando) ultimo = Date.now(); };
  for (const ev of ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll']) addEventListener(ev, mexeu, {passive: true, capture: true});
  setInterval(async () => {
    if (!started || avisando || Date.now() - ultimo < LIMITE) return;
    avisando = true; const box = document.createElement('div'); document.body.appendChild(box);
    box.innerHTML = `<div class="modal" style="z-index:10000"><div class="card" style="max-width:420px"><h3 style="margin-top:0">Você ainda está aí?</h3><p class="small">Por segurança, o PostureLab vai sair desta conta em <b id="idleS">60</b> segundos por falta de uso.${state.dirty ? ' Há uma avaliação com alterações não salvas.' : ''}</p><div class="row" style="justify-content:flex-end"><button class="btn pri" id="idleOk">Continuar conectado</button></div></div></div>`;
    const fim = Date.now() + AVISO;
    const t = setInterval(async () => {
      const r = Math.max(0, Math.ceil((fim - Date.now()) / 1000)); const el = box.querySelector('#idleS'); if (el) el.textContent = r;
      if (r <= 0) { clearInterval(t); avisando = false; box.remove(); layer.innerHTML = ''; started = false; try { await sb.auth.signOut(); } catch (e) {} screenLogin('Você saiu por inatividade. Entre de novo para continuar.'); }
    }, 1000);
    box.querySelector('#idleOk').onclick = () => { clearInterval(t); avisando = false; ultimo = Date.now(); box.remove(); };
  }, 30 * 1000);
})();
setTimeout(() => getPose().catch(() => {}), 2500);
window.__test = {compute, summarize, fromLandmarks, hansFactor, state, S, detect, screenEval, screenResult, VIEWS, templatePts, screenPlan, sugestao, achados};
}
