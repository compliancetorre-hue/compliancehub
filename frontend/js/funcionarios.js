// ══════════════════════════════════════════
// MÓDULO FUNCIONÁRIOS — Ativos / Desligados / Importar planilha
// ══════════════════════════════════════════
// Identidade do funcionário = MATRÍCULA (coluna "Chapa" da planilha), NUNCA
// o nome: a lista real tem homônimos (nomes iguais para pessoas diferentes),
// então usar o nome como chave descartaria gente de verdade. A matrícula é
// única. Isso também é o que faz "nomes/linhas repetidas serem ignoradas":
// se a mesma matrícula aparecer duas vezes na planilha, a segunda é ignorada.
//
// Regra de importação: quem está na planilha nova = ATIVO. Quem estava ativo
// e sumiu da planilha nova = DESLIGADO. Matrícula nova = entra em ATIVOS.
// Matrícula que estava desligada e reapareceu = volta pra ATIVOS (recontratação).

let DB_FUNC = [];              // lista de funcionários (ver funcNovo p/ formato)
let _funcTab = 'ativos';       // aba atual: 'ativos' | 'desligados' | 'importar'
let _funcCarregado = false;    // já buscou os dados nesta sessão?
let _funcImportPreview = null; // resultado calculado do arquivo antes de confirmar
const FUNC_KEY = 'ch_funcionarios_v1';

// ── Normalização de texto (para casar cabeçalhos com/sem acento e caixa) ──
function _fNorm(s){ return String(s==null?'':s).normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().trim(); }

// ── Chave de comparação da matrícula: ignora espaços e ZEROS À ESQUERDA.
// A planilha às vezes muda o formato (ex.: "4050" numa e "004050" noutra) —
// sem isso a mesma pessoa virava "desligada" (4050) e "nova ativa" (004050).
function _funcMatKey(m){
  const s = String(m==null?'':m).trim().toUpperCase();
  const semZeros = s.replace(/^0+(?=.)/, '');
  return semZeros;
}

// Junta cadastros que são a MESMA matrícula com formatos diferentes (ex.: 4050
// e 004050), que ficaram duplicados por importações antigas. Mantém o registro
// ATIVO (ou o mais recente), soma as ocorrências dos dois e descarta o outro.
// Devolve quantos registros foram removidos.
function funcMesclarDuplicadas(){
  const grupos = new Map();
  DB_FUNC.forEach(f=>{ const k=_funcMatKey(f.matricula); if(!grupos.has(k)) grupos.set(k,[]); grupos.get(k).push(f); });
  let removidos = 0;
  const nova = [];
  const visto = new Set();
  DB_FUNC.forEach(f=>{
    const k = _funcMatKey(f.matricula);
    if(visto.has(k)) return;
    visto.add(k);
    const g = grupos.get(k);
    if(g.length===1){ nova.push(f); return; }
    // Prioriza ativo; entre iguais, o importado/atualizado mais recentemente.
    const ordem = g.slice().sort((a,b)=>{
      const at = (b.status==='ativo') - (a.status==='ativo');
      if(at) return at;
      return String(b.importadoEm||'').localeCompare(String(a.importadoEm||''));
    });
    const fica = ordem[0];
    const ocs = [], ids = new Set();
    g.forEach(x=>(x.ocorrencias||[]).forEach(o=>{ const id=o&&o.id!=null?String(o.id):JSON.stringify(o); if(!ids.has(id)){ ids.add(id); ocs.push(o); } }));
    if(ocs.length) fica.ocorrencias = ocs;
    const hist = []; g.forEach(x=>(x.historicoFilial||[]).forEach(h=>hist.push(h)));
    if(hist.length) fica.historicoFilial = hist;
    if(!fica.horario){ const h=g.map(x=>x.horario).find(Boolean); if(h) fica.horario=h; }
    if(!fica.importadoEm){ const imp=g.map(x=>x.importadoEm).filter(Boolean).sort()[0]; if(imp) fica.importadoEm=imp; }
    if(fica.status==='ativo') fica.desligadoEm = '';
    nova.push(fica);
    removidos += g.length-1;
  });
  if(removidos) DB_FUNC = nova;
  return removidos;
}

// ── Resolve o nome legível da filial a partir do código (usa o cadastro de
// Filiais do app quando houver correspondência; senão "Filial ‹código›") ──
function funcFilialLabel(cod){
  cod = String(cod||'').trim();
  if(!cod) return '—';
  try {
    const n = parseInt(cod,10);
    const match = (DB.filiais||[]).find(f => {
      const fn = String(f.nome||'').trim();
      return (!isNaN(n) && parseInt(fn,10)===n) || fn.startsWith(cod+'.') || fn.startsWith(cod+' ') || fn===cod;
    });
    if(match) return match.nome;
  } catch(e){}
  return 'Filial ' + cod;
}

// ══════════════════════════════════════════
// CARGA / PERSISTÊNCIA
// ══════════════════════════════════════════
function funcSaveLocal(){
  try { localStorage.setItem(FUNC_KEY, JSON.stringify(DB_FUNC)); } catch(e){ console.warn('funcSaveLocal:', e.message); }
}
function funcLoadLocal(){
  try { const raw = localStorage.getItem(FUNC_KEY); if(raw){ const a = JSON.parse(raw); if(Array.isArray(a)) DB_FUNC = a; } } catch(e){}
}

// Busca do Supabase (lazy — só quando o módulo abre, nunca no login).
// A lista INTEIRA fica num único registro (id='main') da tabela
// funcionarios_lista, no campo jsonb "lista" — mesmo padrão do Flow Board
// (fbboards). Isso evita o teto de ~1.000 linhas que a leitura/gravação
// linha-a-linha tinha (por isso, ao dar F5, só voltavam ~1.000). Cai pro
// cache local se a tabela não existir/offline.
async function funcCarregar(force){
  if(_funcCarregado && !force) return;
  funcLoadLocal();
  if(typeof USE_SUPABASE !== 'undefined' && USE_SUPABASE && typeof _edgeGet === 'function'){
    try {
      const rows = await _edgeGet('funcionarios_lista?id=main');
      const lista = (Array.isArray(rows) && rows[0] && Array.isArray(rows[0].lista)) ? rows[0].lista : null;
      if(lista && lista.length){
        DB_FUNC = lista;
        funcSaveLocal();
        _funcNuvem = true;
      } else if(Array.isArray(rows)){
        // Tabela existe mas sem registro ainda — mantém o cache local.
        _funcNuvem = true;
      }
    } catch(e){
      // Tabela ainda não criada ou sem conexão — usa só o cache local.
      _funcNuvem = false;
      console.warn('[funcionarios] Supabase indisponível, usando cache local:', e.message);
    }
  }
  const mesclados = funcMesclarDuplicadas();
  if(mesclados){
    console.info(`[funcionarios] ${mesclados} cadastro(s) duplicado(s) por formato de matrícula (ex.: 4050 x 004050) foram unificados.`);
    funcSaveLocal();
    if(_funcNuvem) funcSalvarSupabase();
    if(typeof auditLog==='function') auditLog('update','funcionarios',`${mesclados} cadastro(s) duplicado(s) por zeros à esquerda na matrícula unificado(s)`,{mesclados});
  }
  _funcCarregado = true;
}
let _funcNuvem = false;

// Salva a lista INTEIRA como um único registro (id='main'). Uma escrita só,
// sem lotes — some tanto o teto de leitura quanto o de gravação por linha.
async function funcSalvarSupabase(){
  if(!(typeof USE_SUPABASE !== 'undefined' && USE_SUPABASE) || typeof sbUpsert !== 'function') return {ok:0, erro:'sem supabase'};
  try {
    await sbUpsert('funcionarios_lista', { id:'main', lista: DB_FUNC, updated_at: new Date().toISOString() });
    return {ok: DB_FUNC.length};
  } catch(e){
    console.warn('[funcionarios] salvar na nuvem falhou:', e.message);
    return {ok:0, erro:e.message};
  }
}

// ══════════════════════════════════════════
// PARSE DA PLANILHA
// ══════════════════════════════════════════
// Recebe o array de objetos do XLSX.utils.sheet_to_json e devolve a lista
// normalizada { matricula, nome, filial, cargo, secao, admissao, situacao },
// já sem duplicatas de matrícula (a 1ª ocorrência vence, as demais são ignoradas).
const FUNC_COLS_HORARIO = ['Descrição do Horário','Descricao do Horario','Descrição Horário','Descricao Horario','Descrição do Horario','Horário','Horario','Horário de Trabalho','Horario de Trabalho','Jornada'];

// Lê uma aba à parte (ex.: "Descrição do Horário") que tenha Chapa + horário
// e devolve Map(chaveMatrícula → horário). Vazio se a aba não tiver as colunas.
function funcHorariosDeAba(rowsObj){
  const mapa = new Map();
  if(!Array.isArray(rowsObj) || !rowsObj.length) return mapa;
  const chaves = Object.keys(rowsObj[0]);
  const acha = (alvos)=>{ for(const alvo of alvos){ const k = chaves.find(c=>_fNorm(c)===_fNorm(alvo)); if(k) return k; } return null; };
  const kMat = acha(['Chapa','Matrícula','Matricula']);
  const kHor = acha(FUNC_COLS_HORARIO);
  if(!kMat || !kHor) return mapa;
  rowsObj.forEach(r=>{
    const m = String(r[kMat]==null?'':r[kMat]).trim();
    const h = String(r[kHor]==null?'':r[kHor]).trim();
    if(m && h && !mapa.has(_funcMatKey(m))) mapa.set(_funcMatKey(m), h);
  });
  return mapa;
}

function funcParsePlanilha(rowsObj){
  if(!Array.isArray(rowsObj) || !rowsObj.length) return {lista:[], ignoradasDup:0, erro:'Planilha vazia.'};
  // Mapeia cada cabeçalho da planilha (com acento/caixa variada) p/ a chave certa.
  const amostra = rowsObj[0];
  const chaves = Object.keys(amostra);
  const acha = (alvos)=>{ for(const alvo of alvos){ const k = chaves.find(c=>_fNorm(c)===_fNorm(alvo)); if(k) return k; } return null; };
  const kMat  = acha(['Chapa','Matrícula','Matricula']);
  const kNome = acha(['Nome']);
  const kFil  = acha(['Código da Filial','Codigo da Filial','Cod da Filial','Filial']);
  const kCargo= acha(['Nome Função','Nome Funcao','Função','Funcao','Nome do Cargo','Cargo']);
  const kSecao= acha(['Descrição Seção','Descricao Secao','Descrição da Seção','Seção','Secao']);
  const kAdm  = acha(['Data de Admissão','Data de Admissao','Admissão','Admissao']);
  const kSit  = acha(['Descrição da Situação','Descricao da Situacao','Situação','Situacao']);
  const kHor  = acha(FUNC_COLS_HORARIO);
  if(!kMat || !kNome) return {lista:[], ignoradasDup:0, erro:'Não encontrei as colunas obrigatórias "Chapa" (matrícula) e/ou "Nome" na planilha.'};

  const vistos = new Set();
  const lista = [];
  let ignoradasDup = 0;
  const fmt = (v)=>{
    if(v==null) return '';
    if(v instanceof Date){ const p=n=>String(n).padStart(2,'0'); return `${v.getFullYear()}-${p(v.getMonth()+1)}-${p(v.getDate())}`; }
    return String(v).trim();
  };
  for(const r of rowsObj){
    const matricula = fmt(r[kMat]);
    const nome = fmt(r[kNome]);
    if(!matricula || !nome) continue;             // linha sem os campos-chave
    const chave = _funcMatKey(matricula);
    if(vistos.has(chave)){ ignoradasDup++; continue; } // duplicata (inclusive 4050 x 004050) → ignora
    vistos.add(chave);
    lista.push({
      matricula, nome,
      filial: kFil?fmt(r[kFil]):'',
      cargo: kCargo?fmt(r[kCargo]):'', secao: kSecao?fmt(r[kSecao]):'',
      admissao: kAdm?fmt(r[kAdm]):'', situacao: kSit?fmt(r[kSit]):'',
      // Só inclui "horario" se a coluna existir — assim uma planilha sem ela
      // não apaga o horário já gravado (Object.assign na importação).
      ...(kHor ? { horario: fmt(r[kHor]) } : {}),
    });
  }
  return {lista, ignoradasDup, erro: lista.length?'':'Nenhuma linha válida encontrada na planilha.'};
}

// Filial mudou? Compara ignorando espaços/zeros à esquerda ("01" = "1").
function _funcMudouFilial(atual, nova){
  const a = _funcMatKey(atual.filial), b = _funcMatKey(nova.filial);
  return !!(a && b && a!==b);
}

// Calcula o diff entre a planilha nova e o estado atual (SEM aplicar ainda).
function funcCalcularDiff(listaPlanilha){
  const porMat = new Map(DB_FUNC.map(f=>[_funcMatKey(f.matricula), f]));
  const naPlanilha = new Set(listaPlanilha.map(f=>_funcMatKey(f.matricula)));
  const novos=[], reativados=[], mantidos=[], desligados=[], mudouFilial=[];
  for(const nova of listaPlanilha){
    const atual = porMat.get(_funcMatKey(nova.matricula));
    if(atual && _funcMudouFilial(atual, nova)) mudouFilial.push({ atual, nova });
    if(!atual) novos.push(nova);
    else if(atual.status==='desligado') reativados.push(nova);
    else mantidos.push(nova);
  }
  for(const f of DB_FUNC){
    if(f.status==='ativo' && !naPlanilha.has(_funcMatKey(f.matricula))) desligados.push(f);
  }
  return {novos, reativados, mantidos, desligados, mudouFilial};
}

// ══════════════════════════════════════════
// APLICAR IMPORTAÇÃO
// ══════════════════════════════════════════
async function funcAplicarImportacao(){
  if(!_funcImportPreview){ alert('Selecione e processe uma planilha primeiro.'); return; }
  const { listaPlanilha, diff } = _funcImportPreview;
  const agora = new Date().toISOString();
  funcMesclarDuplicadas(); // garante base limpa antes de comparar
  const porMat = new Map(DB_FUNC.map(f=>[_funcMatKey(f.matricula), f]));
  const naPlanilhaKeys = new Set(listaPlanilha.map(n=>_funcMatKey(n.matricula)));
  const mudados = [];

  // Novos e reativados/mantidos: atualiza os dados e garante status ativo.
  for(const nova of listaPlanilha){
    const atual = porMat.get(_funcMatKey(nova.matricula));
    if(!atual){
      const novo = { ...nova, status:'ativo', importadoEm:agora, desligadoEm:'' };
      porMat.set(_funcMatKey(nova.matricula), novo); mudados.push(novo);
    } else {
      const virouAtivo = atual.status!=='ativo';
      if(_funcMudouFilial(atual, nova)){
        if(!Array.isArray(atual.historicoFilial)) atual.historicoFilial = [];
        atual.historicoFilial.push({ de: String(atual.filial), para: String(nova.filial), em: agora,
          cargoAntes: atual.cargo||'', cargoDepois: nova.cargo||'' });
      }
      Object.assign(atual, nova, { status:'ativo', desligadoEm:'' });
      if(!atual.importadoEm) atual.importadoEm = agora;
      // Só marca como "mudado" (p/ salvar) quem virou ativo ou é dado novo do arquivo.
      mudados.push(atual);
    }
  }
  // Ausentes da planilha que estavam ativos → desligados.
  for(const f of DB_FUNC){
    if(f.status==='ativo' && !naPlanilhaKeys.has(_funcMatKey(f.matricula))){
      f.status='desligado'; f.desligadoEm=agora; mudados.push(f);
    }
  }
  DB_FUNC = Array.from(porMat.values());
  funcSaveLocal();

  if(typeof auditLog==='function'){
    auditLog('import','funcionarios',
      `Planilha importada — ${diff.novos.length} novos, ${diff.reativados.length} reativados, ${diff.desligados.length} desligados`,
      {novos:diff.novos.length, desligados:diff.desligados.length, ignorados:_funcImportPreview.ignoradasDup});
  }

  // Persiste na nuvem (best-effort) — grava a lista inteira num registro só.
  const dupCount = _funcImportPreview ? _funcImportPreview.ignoradasDup : _ultimaDupCount;
  const res = await funcSalvarSupabase();

  _funcImportPreview = null;
  _funcTab = 'ativos';
  renderFuncionarios();
  const msgNuvem = res.erro
    ? '\n\n⚠️ Salvo localmente, mas a sincronização na nuvem falhou (a tabela "funcionarios_lista" pode não existir ainda). Veja o passo do CREATE TABLE.'
    : (res.ok ? `\n\n☁️ ${res.ok} registros sincronizados na nuvem.` : '');
  alert(`✅ Importação concluída!\n\n• ${diff.novos.length} novos funcionários (ativos)\n• ${diff.reativados.length} reativados\n• ${diff.desligados.length} desligados\n• ${diff.mantidos.length} mantidos\n• ${dupCount} linhas duplicadas ignoradas`+msgNuvem);
}
let _ultimaDupCount = 0;

// ══════════════════════════════════════════
// UPLOAD / LEITURA DO ARQUIVO
// ══════════════════════════════════════════
function funcHandleFile(ev){
  const file = ev.target.files && ev.target.files[0];
  if(!file) return;
  const ext = (file.name.split('.').pop()||'').toLowerCase();
  const box = document.getElementById('func-import-preview');
  if(box) box.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-muted)">⏳ Lendo planilha...</div>';
  if(ext!=='xlsx' && ext!=='xls' && ext!=='csv'){ if(box) box.innerHTML='<p style="color:var(--danger)">Formato não suportado. Use .xlsx ou .csv.</p>'; return; }
  const reader = new FileReader();
  reader.onload = e => {
    try {
      if(typeof XLSX === 'undefined'){ if(box) box.innerHTML='<p style="color:var(--danger)">Biblioteca de leitura de planilha ainda carregando — tente de novo em instantes.</p>'; return; }
      const wb = XLSX.read(e.target.result, {type:'array', cellDates:true, codepage:65001});
      // Procura a aba que REALMENTE tem a lista de ativos (colunas "Chapa" e
      // "Nome"), em vez de assumir a primeira. Exportações às vezes vêm com
      // uma tabela dinâmica/resumo na 1ª aba e os dados numa aba seguinte —
      // era isso que dava "não tem o nome chapa".
      let parsed = null, ultimoErro = '';
      for(const nomeAba of wb.SheetNames){
        const ws = wb.Sheets[nomeAba];
        if(!ws) continue;
        const rows = XLSX.utils.sheet_to_json(ws, {defval:'', raw:true, cellDates:true});
        const p = funcParsePlanilha(rows);
        if(!p.erro && p.lista.length){ parsed = p; break; }
        if(p.erro) ultimoErro = p.erro;
      }
      if(parsed){
        // Horário pode vir numa ABA separada ("Descrição do Horário"): procura em
        // todas as abas e preenche quem ainda não tem horário na lista principal.
        for(const nomeAba of wb.SheetNames){
          const ws = wb.Sheets[nomeAba]; if(!ws) continue;
          const mapa = funcHorariosDeAba(XLSX.utils.sheet_to_json(ws, {defval:'', raw:false}));
          if(!mapa.size) continue;
          parsed.lista.forEach(f=>{ if(!f.horario){ const h = mapa.get(_funcMatKey(f.matricula)); if(h) f.horario = h; } });
        }
      }
      if(!parsed){ if(box) box.innerHTML='<p style="color:var(--danger)">⚠️ '+escapeHtml(ultimoErro||'Nenhuma aba com as colunas "Chapa" e "Nome" foi encontrada. Exporte a lista de ativos (não uma tabela dinâmica/resumo).')+'</p>'; return; }
      const diff = funcCalcularDiff(parsed.lista);
      _funcImportPreview = { listaPlanilha: parsed.lista, diff, ignoradasDup: parsed.ignoradasDup };
      _ultimaDupCount = parsed.ignoradasDup;
      funcRenderPreview(file.name, parsed, diff);
    } catch(err){ if(box) box.innerHTML='<p style="color:var(--danger)">Erro ao ler a planilha: '+escapeHtml(err.message)+'</p>'; }
  };
  reader.readAsArrayBuffer(file);
}

function funcRenderPreview(nomeArquivo, parsed, diff){
  const box = document.getElementById('func-import-preview');
  if(!box) return;
  const primeiraVez = DB_FUNC.length===0;
  const card = (cor,icone,num,lbl)=>`<div style="flex:1;min-width:120px;background:${cor}12;border:1px solid ${cor}44;border-radius:10px;padding:12px 14px">
    <div style="font-size:1.5rem;font-weight:800;color:${cor}">${icone} ${num}</div><div style="font-size:.78rem;color:var(--text-muted);margin-top:2px">${lbl}</div></div>`;
  box.innerHTML = `
    <div style="background:#f0fdf9;border:1px solid #6ee7b7;border-radius:10px;padding:12px 16px;margin-bottom:14px;font-size:.85rem;color:#065f46">
      📄 <strong>${escapeHtml(nomeArquivo)}</strong> — ${parsed.lista.length} funcionários lidos${parsed.ignoradasDup?` · ${parsed.ignoradasDup} duplicata(s) por matrícula ignorada(s)`:''}.
    </div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:16px">
      ${card('#22c55e','🟢',diff.novos.length,'Novos (entram em Ativos)')}
      ${card('#3b82f6','🔵',diff.reativados.length,'Reativados (voltam a Ativos)')}
      ${card('#64748b','⚪',diff.mantidos.length,'Mantidos (já ativos)')}
      ${card('#ef4444','🔴',diff.desligados.length,'Desligados (sumiram da planilha)')}
      ${(diff.mudouFilial||[]).length ? card('#8b5cf6','🔀',diff.mudouFilial.length,'Mudaram de filial') : ''}
    </div>
    ${(diff.mudouFilial||[]).length ? `<div style="margin-bottom:14px"><div style="font-size:.82rem;font-weight:700;color:#7c3aed;margin-bottom:6px">Mudança de filial — será registrada no histórico (${diff.mudouFilial.length}):</div><div style="max-height:160px;overflow-y:auto;border:1px solid #ddd6fe;border-radius:8px;padding:8px 12px;font-size:.8rem">${diff.mudouFilial.slice(0,200).map(x=>`<div style="padding:2px 0"><span style="font-family:'DM Mono',monospace;color:#64748b">${escapeHtml(x.nova.matricula)}</span> — ${escapeHtml(x.nova.nome)}: <span style="color:#94a3b8">${escapeHtml(funcFilialLabel(x.atual.filial))}</span> → <strong>${escapeHtml(funcFilialLabel(x.nova.filial))}</strong></div>`).join('')}</div></div>` : ''}
    ${!primeiraVez && diff.desligados.length ? `<div style="margin-bottom:14px"><div style="font-size:.82rem;font-weight:700;color:var(--danger);margin-bottom:6px">Serão movidos para DESLIGADOS (${diff.desligados.length}):</div><div style="max-height:160px;overflow-y:auto;border:1px solid #fecaca;border-radius:8px;padding:8px 12px;font-size:.8rem">${diff.desligados.slice(0,200).map(f=>`<div style="padding:2px 0"><span style="font-family:'DM Mono',monospace;color:#64748b">${escapeHtml(f.matricula)}</span> — ${escapeHtml(f.nome)} <span style="color:#94a3b8">(${escapeHtml(funcFilialLabel(f.filial))})</span></div>`).join('')}${diff.desligados.length>200?`<div style="color:#94a3b8;padding-top:4px">…e mais ${diff.desligados.length-200}</div>`:''}</div></div>`:''}
    <div style="display:flex;gap:10px;align-items:center">
      <button class="btn btn-accent" onclick="funcAplicarImportacao()">✅ Confirmar importação</button>
      <button class="btn btn-outline" onclick="funcCancelarImport()">Cancelar</button>
      ${primeiraVez?'<span style="font-size:.78rem;color:var(--text-muted)">Primeira importação — todos entram como ativos.</span>':''}
    </div>`;
}
function funcCancelarImport(){
  _funcImportPreview = null;
  const inp = document.getElementById('func-file-input'); if(inp) inp.value='';
  const box = document.getElementById('func-import-preview'); if(box) box.innerHTML='';
}

// ══════════════════════════════════════════
// RENDER
// ══════════════════════════════════════════
function renderFuncionarios(){
  if(!_funcCarregado){
    funcCarregar().then(()=>renderFuncionarios());
    const c = document.getElementById('func-content');
    if(c) c.innerHTML = '<div style="padding:40px;text-align:center;color:var(--text-muted)">⏳ Carregando funcionários...</div>';
    return;
  }
  const ativos = DB_FUNC.filter(f=>f.status==='ativo');
  const deslig = DB_FUNC.filter(f=>f.status==='desligado');
  const filiaisDistintas = new Set(ativos.map(f=>f.filial).filter(Boolean)).size;
  // KPIs
  const setTxt=(id,v)=>{ const el=document.getElementById(id); if(el) el.textContent=v; };
  setTxt('func-kpi-ativos', ativos.length);
  setTxt('func-kpi-deslig', deslig.length);
  setTxt('func-kpi-filiais', filiaisDistintas);
  setTxt('func-kpi-total', DB_FUNC.length);
  // Abas: destaca a ativa
  document.querySelectorAll('#page-funcionarios .dn-pill-tab').forEach(b=>b.classList.toggle('active', b.dataset.funcTab===_funcTab));
  const content = document.getElementById('func-content');
  if(!content) return;
  const nuvemAviso = !_funcNuvem
    ? '<div style="background:#fffbeb;border:1px solid #fcd34d;border-radius:8px;padding:8px 12px;margin-bottom:12px;font-size:.8rem;color:#92400e">☁️ Sincronização na nuvem pendente — os dados estão salvos só neste navegador. Rode o CREATE TABLE da tabela <code>funcionarios_lista</code> pra sincronizar entre dispositivos.</div>'
    : '';

  if(_funcTab==='importar'){ content.innerHTML = nuvemAviso + funcHtmlImportar(); return; }
  if(_funcTab==='ocorrencias'){ content.innerHTML = nuvemAviso + funcHtmlOcorrencias(); return; }

  funcPopularFiltroFilial();
  funcPopularFiltroCampo('func-filtro-situacao','situacao','Todas as situações');
  funcPopularFiltroCampo('func-filtro-setor','secao','Todos os setores');
  const lista = _funcTab==='ativos' ? ativos : deslig;
  const q = _fNorm((document.getElementById('func-filtro')||{value:''}).value);
  const filialSel = (document.getElementById('func-filtro-filial')||{value:''}).value;
  const sitSel = (document.getElementById('func-filtro-situacao')||{value:''}).value;
  const setorSel = (document.getElementById('func-filtro-setor')||{value:''}).value;
  const filtrada = lista.filter(f =>
    (!filialSel || String(f.filial)===String(filialSel)) &&
    (!sitSel || String(f.situacao)===sitSel) &&
    (!setorSel || String(f.secao)===setorSel) &&
    (!q || _fNorm(f.nome).includes(q) || _fNorm(f.matricula).includes(q) || _fNorm(funcFilialLabel(f.filial)).includes(q) || _fNorm(f.cargo).includes(q))
  );
  content.innerHTML = nuvemAviso + funcHtmlTabela(filtrada, _funcTab);
}

// Popula o dropdown de filtro por filial com as filiais presentes nos dados.
// Só reconstrói quando o conjunto de filiais muda, pra não atrapalhar quem
// está com o menu aberto ou digitando na busca ao mesmo tempo.
function funcPopularFiltroFilial(){
  const sel = document.getElementById('func-filtro-filial');
  if(!sel) return;
  const cods = [...new Set(DB_FUNC.map(f=>f.filial).filter(Boolean).map(String))].sort((a,b)=>{
    const na=parseInt(a,10), nb=parseInt(b,10);
    if(!isNaN(na)&&!isNaN(nb)) return na-nb;
    return a.localeCompare(b);
  });
  if(sel.options.length === cods.length+1) return; // já está populado com o mesmo conjunto
  const atual = sel.value;
  sel.innerHTML = '<option value="">Todas as filiais</option>' +
    cods.map(c=>`<option value="${escapeHtml(c)}">${escapeHtml(funcFilialLabel(c))}</option>`).join('');
  if([...sel.options].some(o=>o.value===atual)) sel.value = atual;
}

// Popula um <select> de filtro com os valores distintos de um campo da lista
// (usado por Situação e Setor/Seção). Só reconstrói quando o conjunto muda,
// pra não atrapalhar quem está com o menu aberto. Mantém a seleção atual.
function funcPopularFiltroCampo(selId, campo, labelTodos){
  const sel = document.getElementById(selId);
  if(!sel) return;
  const vals = [...new Set(DB_FUNC.map(f=>f[campo]).filter(Boolean).map(String))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
  if(sel.options.length === vals.length+1) return; // já populado com o mesmo conjunto
  const atual = sel.value;
  sel.innerHTML = `<option value="">${escapeHtml(labelTodos)}</option>` +
    vals.map(v=>`<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join('');
  if([...sel.options].some(o=>o.value===atual)) sel.value = atual;
}

function funcHtmlImportar(){
  return `
  <div style="max-width:760px">
    <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:14px 18px;margin-bottom:16px;font-size:.85rem;color:#1e3a8a;line-height:1.7">
      Envie a planilha de ativos (ex.: <strong>Lista de ativos DD.MM.AAAA.xlsx</strong>). Ao confirmar:
      <ul style="margin:6px 0 0 18px;padding:0">
        <li>Quem está na planilha e ainda não existe → entra em <strong>Ativos</strong>.</li>
        <li>Quem estava ativo e <strong>não está mais</strong> na planilha → vai pra <strong>Desligados</strong>.</li>
        <li>Matrículas repetidas na planilha → <strong>ignoradas</strong> (a 1ª vale).</li>
      </ul>
    </div>
    <label for="func-file-input" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;border:2px dashed #cbd5e1;border-radius:12px;padding:32px;cursor:pointer;background:#f8fafc;text-align:center">
      <div style="font-size:2rem">📥</div>
      <div style="font-weight:700">Clique para escolher a planilha</div>
      <div style="font-size:.8rem;color:var(--text-muted)">Arquivos .xlsx ou .csv</div>
    </label>
    <input type="file" id="func-file-input" accept=".xlsx,.xls,.csv" style="display:none" onchange="funcHandleFile(event)"/>
    <div id="func-import-preview" style="margin-top:18px"></div>
  </div>`;
}

function funcHtmlTabela(lista, aba){
  if(!lista.length){
    return `<div style="padding:40px;text-align:center;color:var(--text-muted)"><div style="font-size:2.2rem;margin-bottom:8px">${aba==='ativos'?'👥':'📤'}</div><div style="font-weight:700">Nenhum funcionário ${aba==='ativos'?'ativo':'desligado'}${document.getElementById('func-filtro')&&document.getElementById('func-filtro').value?' com esse filtro':''}.</div>${DB_FUNC.length===0?'<div style="font-size:.85rem;margin-top:6px">Comece importando uma planilha na aba <strong>Importar Planilha</strong>.</div>':''}</div>`;
  }
  // Só os campos DESTACADOS aparecem na tabela: matrícula, nome, filial, função
  // e admissão. O restante (seção, situação) abre ao clicar no nome.
  const linhas = lista.map(f=>`<tr style="cursor:pointer" onclick="funcAbrirDetalhe('${escJsAttr(f.matricula)}')" title="Ver todos os dados">
    <td><strong style="font-family:'DM Mono',monospace;font-size:.85rem;color:var(--primary)">${escapeHtml(f.matricula)}</strong></td>
    <td><strong style="font-size:.9rem;color:var(--primary);text-decoration:underline;text-decoration-color:#cbd5e1">${escapeHtml(f.nome)}</strong></td>
    <td><span style="display:inline-block;background:var(--primary);color:#fff;padding:2px 9px;border-radius:20px;font-size:.76rem;font-weight:600">${escapeHtml(funcFilialLabel(f.filial))}</span>${(f.historicoFilial||[]).length?` <span title="Mudou de filial ${f.historicoFilial.length}x — veja o histórico na ficha" style="font-size:.8rem">🔀</span>`:''}</td>
    <td><strong style="font-size:.82rem">${escapeHtml(f.cargo)||'—'}</strong></td>
    <td style="font-size:.78rem;color:#475569;max-width:220px">${escapeHtml(f.horario)||'—'}</td>
    <td><strong style="font-size:.82rem">${escapeHtml(f.admissao)||'—'}</strong></td>
    <td style="text-align:center">${(()=>{const n=(f.ocorrencias||[]).length; return n?`<span style="display:inline-block;min-width:22px;background:#f59e0b;color:#fff;padding:2px 9px;border-radius:20px;font-size:.78rem;font-weight:700" title="${n} ocorrência(s) registrada(s)">${n}</span>`:'<span style="color:var(--text-muted);font-size:.82rem">0</span>';})()}</td>
  </tr>`).join('');
  return `<div class="table-wrap"><table>
    <thead><tr>
      <th>Matrícula</th><th>Nome</th><th>Filial</th><th>Função</th><th>Horário</th><th>Admissão</th><th style="text-align:center">Ocorrências</th>
    </tr></thead>
    <tbody>${linhas}</tbody>
  </table></div>
  <div style="margin-top:8px;font-size:.78rem;color:var(--text-muted)">Exibindo ${lista.length} funcionário(s) — clique em um nome para ver todos os dados.</div>`;
}

// Aba "Ocorrências": lista TODAS as ocorrências (advertência/reciclagem/
// suspensão/observação) de todos os funcionários, mais recentes primeiro.
function funcHtmlOcorrencias(){
  const todas = [];
  DB_FUNC.forEach(f=>{ (f.ocorrencias||[]).forEach(o=>{ todas.push({ o, mat:f.matricula, nome:f.nome, filial:f.filial }); }); });
  if(!todas.length){
    return `<div style="padding:40px;text-align:center;color:var(--text-muted)"><div style="font-size:2.2rem;margin-bottom:8px">📋</div><div style="font-weight:700">Nenhuma ocorrência registrada ainda.</div><div style="font-size:.85rem;margin-top:6px">Abra um funcionário na aba <strong>Ativos</strong> e registre uma advertência, reciclagem, suspensão ou observação.</div></div>`;
  }
  // Busca (campo fica fora da área que re-renderiza, então não perde o foco)
  const q = _fNorm((document.getElementById('func-oc-busca')||{value:''}).value);
  let lista = todas;
  if(q){
    lista = todas.filter(({o,mat,nome})=>{
      const lbl = (FUNC_OC_TIPOS[o.tipo]||{}).lbl || o.tipo || '';
      return _fNorm(nome).includes(q) || _fNorm(mat).includes(q) ||
             _fNorm(o.motivo||'').includes(q) || _fNorm(lbl).includes(q) ||
             _fNorm('nº '+(o.numero||'')).includes(q) || _fNorm(String(o.numero||'')).includes(q);
    });
  }
  if(!lista.length){
    return `<div style="padding:40px;text-align:center;color:var(--text-muted)"><div style="font-size:2rem;margin-bottom:8px">🔍</div><div style="font-weight:700">Nenhuma ocorrência encontrada para essa busca.</div></div>`;
  }
  lista.sort((a,b)=>String(b.o.data||'').localeCompare(String(a.o.data||'')));
  const linhas = lista.map(({o,mat,nome,filial})=>{
    const ti = FUNC_OC_TIPOS[o.tipo] || { lbl:o.tipo, cor:'#64748b', ic:'📌' };
    const mtv = String(o.motivo||'');
    return `<tr style="cursor:pointer" onclick="funcAbrirDetalhe('${escJsAttr(mat)}')" title="Abrir ficha do funcionário">
      <td><strong style="font-size:.82rem;white-space:nowrap">${escapeHtml(String(o.data||'').split('T')[0])}</strong></td>
      <td><span style="font-family:'DM Mono',monospace;font-size:.82rem;font-weight:700;color:var(--primary)">Nº ${o.numero||'—'}</span></td>
      <td><strong style="font-size:.88rem;color:var(--primary);text-decoration:underline;text-decoration-color:#cbd5e1">${escapeHtml(nome)}</strong><br><span style="font-size:.72rem;color:var(--text-muted);font-family:'DM Mono',monospace">${escapeHtml(mat)}</span></td>
      <td><span style="display:inline-block;background:${ti.cor}1a;color:${ti.cor};padding:2px 9px;border-radius:20px;font-size:.76rem;font-weight:700;white-space:nowrap">${ti.ic} ${escapeHtml(ti.lbl)}</span></td>
      <td><span style="font-size:.78rem;white-space:nowrap">${escapeHtml(funcFilialLabel(filial))}</span></td>
      <td><span style="font-size:.8rem;color:#334155">${escapeHtml(mtv.length>90 ? mtv.slice(0,90)+'…' : mtv)}</span></td>
    </tr>`;
  }).join('');
  return `<div class="table-wrap"><table>
    <thead><tr><th>Data</th><th>Nº</th><th>Funcionário</th><th>Tipo</th><th>Filial</th><th>Motivo</th></tr></thead>
    <tbody>${linhas}</tbody>
  </table></div>
  <div style="margin-top:8px;font-size:.78rem;color:var(--text-muted)">Exibindo ${lista.length} de ${todas.length} ocorrência(s)${q?' (filtrado)':''} — clique numa linha para abrir a ficha do funcionário.</div>`;
}

// ── Ficha do funcionário: tipos de registro (advertência/reciclagem/suspensão) ──
const FUNC_OC_TIPOS = {
  advertencia: { lbl:'Advertência', cor:'#f59e0b', ic:'⚠️' },
  reciclagem:  { lbl:'Reciclagem',  cor:'#3b82f6', ic:'🔄' },
  suspensao:   { lbl:'Suspensão',   cor:'#ef4444', ic:'⛔' },
  observacao:  { lbl:'Observação',  cor:'#64748b', ic:'📝' },
};
let _funcOcTipo = null; // tipo selecionado no formulário de novo registro

// ── Detalhe do funcionário (abre ao clicar no nome) — dados + ficha de registros ──
function funcAbrirDetalhe(matricula){
  const f = DB_FUNC.find(x=>String(x.matricula)===String(matricula));
  if(!f) return;
  // fecha qualquer detalhe já aberto (permite re-renderizar após add/excluir)
  document.querySelectorAll('.func-detalhe-overlay').forEach(o=>o.remove());
  _funcOcTipo = null;
  // Backfill: garante um número de ocorrência estável aos registros antigos.
  if(Array.isArray(f.ocorrencias) && f.ocorrencias.some(o=>!o.numero)){
    let maxN = f.ocorrencias.reduce((m,o)=>Math.max(m, o.numero||0), 0);
    f.ocorrencias.slice().sort((a,b)=>String(a.data||'').localeCompare(String(b.data||'')))
      .forEach(o=>{ if(!o.numero) o.numero = ++maxN; });
    funcSaveLocal(); funcSalvarSupabase();
  }
  const linha = (lbl,val,destaque)=>`<div style="display:flex;justify-content:space-between;gap:16px;padding:9px 0;border-bottom:1px solid #f1f5f9">
    <span style="font-size:.8rem;color:var(--text-muted)">${lbl}</span>
    <span style="font-size:.86rem;font-weight:${destaque?'700':'500'};text-align:right;${destaque?'color:var(--primary)':''}">${val||'—'}</span></div>`;
  const isAtivo = f.status==='ativo';
  const mat = escapeHtml(f.matricula);

  // Lista de registros (mais recentes primeiro)
  const ocs = (f.ocorrencias||[]).slice().sort((a,b)=>String(b.data||'').localeCompare(String(a.data||'')));
  const ocsHtml = ocs.length ? ocs.map(o=>{
    const ti = FUNC_OC_TIPOS[o.tipo] || { lbl:o.tipo, cor:'#64748b', ic:'📌' };
    return `<div style="border:1px solid #e2e8f0;border-left:3px solid ${ti.cor};border-radius:8px;padding:8px 10px;margin-bottom:8px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <span style="font-weight:700;font-size:.82rem;color:${ti.cor}">${ti.ic} ${ti.lbl}${o.numero?` <span style="background:${ti.cor}1a;color:${ti.cor};font-size:.68rem;padding:1px 6px;border-radius:20px;margin-left:2px">Nº ${o.numero}</span>`:''}</span>
        <div style="display:flex;align-items:center;gap:8px">
          <span style="font-size:.72rem;color:#94a3b8">${escapeHtml(String(o.data||'').split('T')[0])}${o.autor?' · '+escapeHtml(o.autor):''}</span>
          <button onclick="funcDelOcorrencia('${escJsAttr(f.matricula)}','${escJsAttr(o.id)}')" title="Excluir registro" style="background:none;border:none;color:#ef4444;cursor:pointer;font-size:.95rem;line-height:1">🗑️</button>
        </div>
      </div>
      <div style="font-size:.82rem;color:#334155;margin-top:4px;white-space:pre-wrap">${escapeHtml(o.motivo)}</div>
    </div>`;
  }).join('') : '<div style="font-size:.8rem;color:#94a3b8;padding:4px 0 8px">Nenhum registro na ficha ainda.</div>';

  const btnTipo = (tipo)=>{ const ti=FUNC_OC_TIPOS[tipo]; return `<button type="button" class="func-oc-btn" onclick="funcSelOcTipo(this,'${tipo}')" style="flex:1;min-width:100px;background:#f1f5f9;color:#334155;border:1px solid #cbd5e1;border-radius:8px;padding:8px 6px;cursor:pointer;font-size:.8rem;font-weight:600">${ti.ic} ${ti.lbl}</button>`; };

  const overlay = document.createElement('div');
  overlay.className = 'func-detalhe-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;animation:fadeIn .15s ease';
  overlay.innerHTML = `
    <div style="background:var(--card);border-radius:16px;max-width:520px;width:100%;max-height:90vh;overflow-y:auto;box-shadow:0 24px 70px rgba(0,0,0,.35)">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:18px 22px;background:linear-gradient(135deg,var(--primary),var(--primary-light,#1e3a5f));border-radius:16px 16px 0 0;position:sticky;top:0">
        <div style="min-width:0">
          <div style="color:#fff;font-weight:800;font-size:1.05rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(f.nome)}</div>
          <div style="color:rgba(255,255,255,.8);font-size:.78rem;margin-top:2px">Matrícula ${mat} · <span style="background:${isAtivo?'rgba(34,197,94,.9)':'rgba(239,68,68,.9)'};padding:1px 8px;border-radius:20px;font-weight:700">${isAtivo?'ATIVO':'DESLIGADO'}</span></div>
        </div>
        <button onclick="this.closest('.func-detalhe-overlay').remove()" style="background:rgba(255,255,255,.18);border:none;color:#fff;width:30px;height:30px;border-radius:50%;cursor:pointer;flex-shrink:0;font-size:1rem">✕</button>
      </div>
      <div style="padding:14px 22px 22px">
        ${linha('Matrícula', `<span style="font-family:'DM Mono',monospace">${mat}</span>`, true)}
        ${linha('Nome', escapeHtml(f.nome), true)}
        ${linha('Filial', escapeHtml(funcFilialLabel(f.filial)), true)}
        ${linha('Função', escapeHtml(f.cargo), true)}
        ${linha('Data de admissão', escapeHtml(f.admissao), true)}
        ${linha('Horário', escapeHtml(f.horario))}
        ${linha('Seção', escapeHtml(f.secao))}
        ${linha('Situação', escapeHtml(f.situacao))}
        ${f.importadoEm ? linha('Importado em', escapeHtml((f.importadoEm||'').split('T')[0])) : ''}

        ${(()=>{
          const h = (f.historicoFilial||[]).slice().sort((a,b)=>String(b.em||'').localeCompare(String(a.em||'')));
          if(!h.length) return '';
          const dt = v => { const d=String(v||'').split('T')[0].split('-'); return d.length===3?`${d[2]}/${d[1]}/${d[0]}`:escapeHtml(v||''); };
          return `<div style="margin-top:16px">
            <div style="font-weight:800;font-size:.9rem;color:var(--primary);margin-bottom:8px">🔀 Histórico de Filial</div>
            ${h.map(x=>`<div style="border:1px solid #e2e8f0;border-left:3px solid #8b5cf6;border-radius:8px;padding:7px 10px;margin-bottom:6px;font-size:.82rem">
              <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
                <span><span style="color:#64748b">${escapeHtml(funcFilialLabel(x.de))}</span> → <strong>${escapeHtml(funcFilialLabel(x.para))}</strong></span>
                <span style="font-size:.72rem;color:#94a3b8">${dt(x.em)}</span>
              </div>
              ${x.cargoAntes && x.cargoDepois && x.cargoAntes!==x.cargoDepois ? `<div style="font-size:.74rem;color:#64748b;margin-top:2px">Função: ${escapeHtml(x.cargoAntes)} → ${escapeHtml(x.cargoDepois)}</div>` : ''}
            </div>`).join('')}
          </div>`;
        })()}

        <div style="margin-top:16px">
          <div style="font-weight:800;font-size:.9rem;color:var(--primary);margin-bottom:8px">📋 Ficha de Registros</div>
          ${ocsHtml}
        </div>

        <div style="border-top:1px solid #e2e8f0;margin-top:12px;padding-top:12px">
          <div style="font-weight:700;font-size:.85rem;margin-bottom:8px">➕ Novo registro</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">
            ${btnTipo('advertencia')}${btnTipo('reciclagem')}${btnTipo('suspensao')}${btnTipo('observacao')}
          </div>
          <textarea id="func-oc-motivo" placeholder="Escreva o motivo / a observação do registro..." style="width:100%;min-height:72px;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:.85rem;font-family:inherit;resize:vertical;box-sizing:border-box"></textarea>
          <button type="button" class="btn btn-accent" style="margin-top:10px;width:100%;justify-content:center" onclick="funcAddOcorrencia('${escJsAttr(f.matricula)}')">✅ Confirmar registro</button>
        </div>
      </div>
    </div>`;
  overlay.addEventListener('click', e=>{ if(e.target===overlay) overlay.remove(); });
  document.body.appendChild(overlay);
}

// Seleciona o tipo do novo registro (destaca o botão escolhido).
function funcSelOcTipo(el, tipo){
  _funcOcTipo = tipo;
  const ti = FUNC_OC_TIPOS[tipo];
  el.parentElement.querySelectorAll('.func-oc-btn').forEach(b=>{ b.style.background='#f1f5f9'; b.style.color='#334155'; b.style.borderColor='#cbd5e1'; });
  if(ti){ el.style.background=ti.cor; el.style.color='#fff'; el.style.borderColor=ti.cor; }
}

// Adiciona um registro à ficha do funcionário e persiste.
function funcAddOcorrencia(matricula){
  const f = DB_FUNC.find(x=>String(x.matricula)===String(matricula));
  if(!f) return;
  if(!_funcOcTipo){ alert('Selecione o tipo do registro: Advertência, Reciclagem, Suspensão ou Observação.'); return; }
  const motivo = (document.getElementById('func-oc-motivo')||{value:''}).value.trim();
  if(!motivo){ alert('Escreva o motivo / a observação do registro.'); return; }
  if(!Array.isArray(f.ocorrencias)) f.ocorrencias = [];
  const ti = FUNC_OC_TIPOS[_funcOcTipo] || { lbl:_funcOcTipo };
  const numero = f.ocorrencias.reduce((m,o)=>Math.max(m, o.numero||0), 0) + 1;
  f.ocorrencias.push({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2,6),
    numero,
    tipo: _funcOcTipo, motivo,
    data: new Date().toISOString(),
    autor: (typeof currentUser!=='undefined' && currentUser) ? (currentUser.nome||currentUser.email||'') : ''
  });
  funcSaveLocal();
  if(typeof auditLog==='function') auditLog('update','funcionarios',`Registro de ${ti.lbl} Nº ${numero} adicionado — ${f.nome} (mat. ${f.matricula})`,{tipo:_funcOcTipo, numero});
  funcSalvarSupabase();
  if(typeof setSaveIndicator==='function') setSaveIndicator(`✅ Ocorrência Nº ${numero} (${ti.lbl}) registrada`, 'var(--accent)');
  _funcOcTipo = null;
  funcAbrirDetalhe(matricula); // reabre já atualizado
}

// Exclui um registro da ficha.
function funcDelOcorrencia(matricula, ocId){
  const f = DB_FUNC.find(x=>String(x.matricula)===String(matricula));
  if(!f || !Array.isArray(f.ocorrencias)) return;
  if(!confirm('Excluir este registro da ficha do funcionário? Essa ação não pode ser desfeita.')) return;
  f.ocorrencias = f.ocorrencias.filter(o=>String(o.id)!==String(ocId));
  funcSaveLocal();
  if(typeof auditLog==='function') auditLog('delete','funcionarios',`Registro removido da ficha — ${f.nome} (mat. ${f.matricula})`,{});
  funcSalvarSupabase();
  funcAbrirDetalhe(matricula);
}

function switchFuncTab(tab, el){
  _funcTab = tab;
  if(el){ document.querySelectorAll('#page-funcionarios .dn-pill-tab').forEach(b=>b.classList.remove('active')); el.classList.add('active'); }
  const fb = document.getElementById('func-filtro-bar');
  if(fb) fb.style.display = (tab==='importar' || tab==='ocorrencias') ? 'none' : '';
  const ocb = document.getElementById('func-oc-filtro-bar');
  if(ocb) ocb.style.display = (tab==='ocorrencias') ? '' : 'none';
  renderFuncionarios();
}
