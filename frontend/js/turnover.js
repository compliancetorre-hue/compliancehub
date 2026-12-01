// ══════════════════════════════════════════
// RELATÓRIO DE TURNOVER — baseado no módulo Funcionários (DB_FUNC)
// ══════════════════════════════════════════
// Fonte: DB_FUNC (funcionarios.js). Cada registro tem status 'ativo'|'desligado',
// filial (código), secao (setor), cargo (função), admissao e desligadoEm
// (data em que a pessoa sumiu da planilha importada = data do desligamento
// registrada no sistema).
//
// Taxa de turnover (simplificada) de um grupo = desligados / (ativos + desligados).
// Com filtro de período, conta só os desligados dentro do período.

let _tvListaOrdem = { col:'desligadoEm', asc:false };

// Converte 'AAAA-MM-DD', 'AAAA-MM-DDTHH..', 'DD/MM/AAAA' ou serial do Excel em Date.
function _tvData(v){
  if(v==null || v==='') return null;
  if(v instanceof Date) return isNaN(v) ? null : v;
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if(m) return new Date(+m[1], +m[2]-1, +m[3]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if(m){ let a=+m[3]; if(a<100) a+=2000; return new Date(a, +m[2]-1, +m[1]); }
  if(/^\d{4,6}(\.\d+)?$/.test(s)){ const d = new Date(Math.round((parseFloat(s)-25569)*86400000)); return isNaN(d)?null:d; }
  const d = new Date(s); return isNaN(d) ? null : d;
}
function _tvFmt(v){ const d=_tvData(v); if(!d) return '—'; const p=n=>String(n).padStart(2,'0'); return `${p(d.getDate())}/${p(d.getMonth()+1)}/${d.getFullYear()}`; }
function _tvMeses(f){ // tempo de casa (meses) no desligamento
  const a=_tvData(f.admissao), b=_tvData(f.desligadoEm);
  if(!a||!b||b<a) return null;
  return (b.getFullYear()-a.getFullYear())*12 + (b.getMonth()-a.getMonth());
}
function _tvTempoTxt(m){
  if(m==null) return '—';
  if(m<1) return '< 1 mês';
  if(m<12) return m+(m===1?' mês':' meses');
  const a=Math.floor(m/12), r=m%12;
  return a+(a===1?' ano':' anos')+(r?` e ${r} ${r===1?'mês':'meses'}`:'');
}
function _tvSetor(f){ return String(f.secao||'').trim() || 'Sem setor'; }
function _tvFuncao(f){ return String(f.cargo||'').trim() || 'Sem função'; }
function _tvEsc(s){ return typeof escapeHtml==='function' ? escapeHtml(String(s==null?'':s)) : String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function _tvJs(s){ return String(s).replace(/\\/g,'\\\\').replace(/'/g,"\\'").replace(/"/g,'&quot;'); }

// ── Popula os selects de filtro (filial / setor / função)
function _tvPopularSelects(){
  const selF = document.getElementById('tv-filial');
  const selS = document.getElementById('tv-setor');
  const selC = document.getElementById('tv-funcao');
  const filial = selF ? selF.value : '';
  if(selF){
    const cods = [...new Set(DB_FUNC.map(f=>String(f.filial||'')).filter(Boolean))].sort((a,b)=>{
      const na=parseInt(a,10), nb=parseInt(b,10); return (!isNaN(na)&&!isNaN(nb)) ? na-nb : a.localeCompare(b);
    });
    const prev = selF.value;
    selF.innerHTML = '<option value="">Todas as Lojas/Filiais</option>' + cods.map(c=>`<option value="${_tvEsc(c)}">${_tvEsc(funcFilialLabel(c))}</option>`).join('');
    if(cods.includes(prev)) selF.value = prev;
  }
  const base = filial ? DB_FUNC.filter(f=>String(f.filial)===filial) : DB_FUNC;
  const preencher = (sel, valores, rotulo) => {
    if(!sel) return;
    const prev = sel.value;
    sel.innerHTML = `<option value="">${rotulo}</option>` + valores.map(v=>`<option value="${_tvEsc(v)}">${_tvEsc(v)}</option>`).join('');
    if(valores.includes(prev)) sel.value = prev;
  };
  const setor = selS ? selS.value : '';
  preencher(selS, [...new Set(base.map(_tvSetor))].sort((a,b)=>a.localeCompare(b)), 'Todos os Setores');
  const base2 = setor ? base.filter(f=>_tvSetor(f)===setor) : base;
  preencher(selC, [...new Set(base2.map(_tvFuncao))].sort((a,b)=>a.localeCompare(b)), 'Todas as Funções');
}

// ── Aplica os filtros. Devolve { ativos, deslig } (deslig já respeita o período)
function _tvFiltrar(){
  const g = id => (document.getElementById(id)||{value:''}).value;
  const filial = g('tv-filial'), setor = g('tv-setor'), funcao = g('tv-funcao');
  const periodo = parseInt(g('tv-periodo')||0, 10);
  const limite = periodo ? Date.now() - periodo*86400000 : 0;
  const base = DB_FUNC.filter(f =>
    (!filial || String(f.filial)===filial) &&
    (!setor || _tvSetor(f)===setor) &&
    (!funcao || _tvFuncao(f)===funcao)
  );
  const ativos = base.filter(f=>f.status==='ativo');
  const deslig = base.filter(f=>{
    if(f.status!=='desligado') return false;
    if(!limite) return true;
    const d = _tvData(f.desligadoEm);
    return d && d.getTime() >= limite;
  });
  return { ativos, deslig };
}

// ── Agrupa por uma chave e calcula ativos/desligados/taxa
function _tvAgrupar(ativos, deslig, chaveFn){
  const m = {};
  const pega = k => (m[k] = m[k] || { chave:k, ativos:0, deslig:0, meses:[] });
  ativos.forEach(f=>{ pega(chaveFn(f)).ativos++; });
  deslig.forEach(f=>{ const g=pega(chaveFn(f)); g.deslig++; const mm=_tvMeses(f); if(mm!=null) g.meses.push(mm); });
  return Object.values(m).map(g=>{
    const tot = g.ativos + g.deslig;
    g.taxa = tot ? g.deslig/tot*100 : 0;
    g.tempoMedio = g.meses.length ? Math.round(g.meses.reduce((a,b)=>a+b,0)/g.meses.length) : null;
    return g;
  });
}

const _TV_CORES = ['#ef4444','#f97316','#f59e0b','#8b5cf6','#3b82f6','#ec4899','#14b8a6','#6366f1','#e11d48','#7c3aed','#06b6d4','#84cc16','#fb923c','#10b981','#a855f7'];

// Gráfico de barras horizontal (top N), clicável opcionalmente
function _tvBar(id, linhas, opts){
  const el = document.getElementById(id); if(!el) return;
  opts = opts||{};
  const top = linhas.slice(0, opts.top||12);
  if(!top.length){ el.innerHTML = '<div style="padding:14px;color:var(--text-muted);font-size:.82rem">Sem desligamentos com esses filtros.</div>'; return; }
  const max = Math.max(...top.map(l=>l.val), opts.max||0, 1);
  el.innerHTML = top.map((l,i)=>{
    const pct = Math.round(l.val/max*100);
    const cor = opts.cor || _TV_CORES[i % _TV_CORES.length];
    const click = l.onclick ? ` onclick="${l.onclick}" style="cursor:pointer" title="Filtrar por ${_tvEsc(l.label)}"` : '';
    return `<div class="bar-row"${click}>
      <div class="bar-label" style="width:150px;font-size:.74rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${_tvEsc(l.label)}">${_tvEsc(l.label)}</div>
      <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${cor}"></div></div>
      <div class="bar-val" style="min-width:48px">${l.txt!=null?l.txt:l.val}</div>
    </div>`;
  }).join('') + (linhas.length>top.length ? `<div style="font-size:.72rem;color:var(--text-muted);margin-top:6px;text-align:right">mostrando ${top.length} de ${linhas.length}</div>` : '');
}

function tvFiltrarPor(campo, valor){
  const el = document.getElementById('tv-'+campo);
  if(!el) return;
  if(campo==='filial'){ el.value = valor; const s=document.getElementById('tv-setor'); if(s) s.value=''; const c=document.getElementById('tv-funcao'); if(c) c.value=''; }
  else { _tvPopularSelects(); el.value = valor; }
  renderTurnover();
  const p = document.getElementById('page-turnover'); if(p && p.scrollIntoView) p.scrollIntoView({behavior:'smooth', block:'start'});
}
function tvLimparFiltros(){
  ['tv-filial','tv-setor','tv-funcao','tv-periodo'].forEach(id=>{ const e=document.getElementById(id); if(e) e.value=''; });
  renderTurnover();
}
function tvOrdenar(col){
  if(_tvListaOrdem.col===col) _tvListaOrdem.asc = !_tvListaOrdem.asc;
  else _tvListaOrdem = { col, asc: col!=='desligadoEm' };
  renderTurnover();
}

// ══════════════════════════════════════════
// RENDER
// ══════════════════════════════════════════
function renderTurnover(){
  if(typeof _funcCarregado!=='undefined' && !_funcCarregado){
    const k = document.getElementById('tv-kpis');
    if(k) k.innerHTML = '<div style="grid-column:1/-1;padding:30px;text-align:center;color:var(--text-muted)">⏳ Carregando funcionários...</div>';
    funcCarregar().then(()=>renderTurnover());
    return;
  }
  _tvPopularSelects();
  const { ativos, deslig } = _tvFiltrar();
  const totalBase = ativos.length + deslig.length;
  const taxa = totalBase ? deslig.length/totalBase*100 : 0;

  const porFilial = _tvAgrupar(ativos, deslig, f=>String(f.filial||'—'));
  const porSetor  = _tvAgrupar(ativos, deslig, _tvSetor);
  const porFuncao = _tvAgrupar(ativos, deslig, _tvFuncao);
  const byDeslig = (a,b)=> b.deslig-a.deslig || b.taxa-a.taxa;
  const filTop = porFilial.filter(g=>g.deslig).sort(byDeslig)[0];
  const setTop = porSetor.filter(g=>g.deslig).sort(byDeslig)[0];
  const meses = deslig.map(_tvMeses).filter(m=>m!=null);
  const tempoMedio = meses.length ? Math.round(meses.reduce((a,b)=>a+b,0)/meses.length) : null;
  const precoces = meses.filter(m=>m<3).length; // saíram com menos de 3 meses (experiência)

  // ── KPIs
  const kpi = document.getElementById('tv-kpis');
  if(kpi){
    kpi.innerHTML = `
      <div class="stat-card highlight"><div class="stat-icon" style="background:rgba(0,196,154,.2)">👥</div>
        <div><div class="stat-num">${ativos.length}</div><div class="stat-label">Ativos</div></div></div>
      <div class="stat-card"><div class="stat-icon red">📤</div>
        <div><div class="stat-num" style="color:var(--danger)">${deslig.length}</div><div class="stat-label">Desligamentos</div></div></div>
      <div class="stat-card"><div class="stat-icon amber">🔄</div>
        <div><div class="stat-num" style="color:var(--warn)">${taxa.toFixed(1)}%</div><div class="stat-label">Taxa de Turnover</div></div></div>
      <div class="stat-card ${filTop?'kpi-card-clickable':''}" ${filTop?`onclick="tvFiltrarPor('filial','${_tvJs(filTop.chave)}')" title="Filtrar por esta loja"`:''}>
        <div class="stat-icon" style="background:#fee2e2">🏬</div>
        <div style="min-width:0"><div class="stat-num" style="color:var(--danger);font-size:1.05rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${filTop?_tvEsc(funcFilialLabel(filTop.chave)):'—'}</div>
        <div class="stat-label">Loja que mais sai${filTop?` · ${filTop.deslig} saídas`:''}</div></div></div>
      <div class="stat-card ${setTop?'kpi-card-clickable':''}" ${setTop?`onclick="tvFiltrarPor('setor','${_tvJs(setTop.chave)}')" title="Filtrar por este setor"`:''}>
        <div class="stat-icon" style="background:#ede9fe">📂</div>
        <div style="min-width:0"><div class="stat-num" style="color:var(--purple);font-size:1.05rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${setTop?_tvEsc(setTop.chave):'—'}</div>
        <div class="stat-label">Setor que mais sai${setTop?` · ${setTop.deslig} saídas`:''}</div></div></div>
      <div class="stat-card"><div class="stat-icon blue">⏳</div>
        <div><div class="stat-num" style="color:var(--info);font-size:1.05rem">${_tvTempoTxt(tempoMedio)}</div>
        <div class="stat-label">Tempo médio de casa${precoces?` · ${precoces} saíram c/ &lt;3 meses`:''}</div></div></div>`;
    kpi.style.gridTemplateColumns = 'repeat(auto-fit,minmax(170px,1fr))';
  }

  // ── Gráficos
  const fComSaida = porFilial.filter(g=>g.deslig);
  _tvBar('tv-chart-filial', fComSaida.slice().sort(byDeslig).map(g=>({label:funcFilialLabel(g.chave), val:g.deslig, onclick:`tvFiltrarPor('filial','${_tvJs(g.chave)}')`})), {top:15});
  _tvBar('tv-chart-filial-taxa', fComSaida.slice().sort((a,b)=>b.taxa-a.taxa).map(g=>({label:funcFilialLabel(g.chave), val:+g.taxa.toFixed(1), txt:g.taxa.toFixed(1)+'%', onclick:`tvFiltrarPor('filial','${_tvJs(g.chave)}')`})), {top:15, max:100, cor:'#f59e0b'});
  const sComSaida = porSetor.filter(g=>g.deslig);
  _tvBar('tv-chart-setor', sComSaida.slice().sort(byDeslig).map(g=>({label:g.chave, val:g.deslig, onclick:`tvFiltrarPor('setor','${_tvJs(g.chave)}')`})), {top:15});
  _tvBar('tv-chart-funcao', porFuncao.filter(g=>g.deslig).sort(byDeslig).map(g=>({label:g.chave, val:g.deslig, onclick:`tvFiltrarPor('funcao','${_tvJs(g.chave)}')`})), {top:12, cor:'#8b5cf6'});

  // Desligamentos por mês (últimos 12 meses, pela data registrada no sistema)
  const hoje = new Date();
  const mesesLinhas = [];
  for(let i=11;i>=0;i--){
    const d = new Date(hoje.getFullYear(), hoje.getMonth()-i, 1);
    const n = deslig.filter(f=>{ const x=_tvData(f.desligadoEm); return x && x.getFullYear()===d.getFullYear() && x.getMonth()===d.getMonth(); }).length;
    mesesLinhas.push({ label: d.toLocaleDateString('pt-BR',{month:'short', year:'2-digit'}).replace('.',''), val:n });
  }
  const elMes = document.getElementById('tv-chart-mes');
  if(elMes){
    const max = Math.max(...mesesLinhas.map(m=>m.val), 1);
    elMes.innerHTML = `<div style="display:flex;align-items:flex-end;gap:6px;height:150px;padding-top:10px">` +
      mesesLinhas.map(m=>`<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;min-width:0">
        <div style="font-size:.7rem;font-weight:700;color:var(--text-muted);margin-bottom:3px">${m.val||''}</div>
        <div style="width:100%;max-width:38px;height:${Math.round(m.val/max*110)}px;min-height:${m.val?3:0}px;background:#ef4444;border-radius:5px 5px 0 0"></div>
        <div style="font-size:.66rem;color:var(--text-muted);margin-top:4px;white-space:nowrap">${m.label}</div></div>`).join('') + '</div>';
  }

  // Tempo de casa no desligamento
  const faixas = [['< 3 meses',0,3],['3–6 meses',3,6],['6–12 meses',6,12],['1–2 anos',12,24],['2–5 anos',24,60],['5+ anos',60,1e9]];
  const elTempo = document.getElementById('tv-chart-tempo');
  if(elTempo){
    const linhas = faixas.map(([l,a,b])=>({label:l, val:meses.filter(m=>m>=a&&m<b).length}));
    const max = Math.max(...linhas.map(l=>l.val),1);
    elTempo.innerHTML = meses.length ? linhas.map((l,i)=>`<div class="bar-row">
      <div class="bar-label" style="width:150px;font-size:.74rem">${l.label}</div>
      <div class="bar-track"><div class="bar-fill" style="width:${Math.round(l.val/max*100)}%;background:${['#ef4444','#f97316','#f59e0b','#3b82f6','#6366f1','#10b981'][i]}"></div></div>
      <div class="bar-val" style="min-width:48px">${l.val}</div></div>`).join('')
      : '<div style="padding:14px;color:var(--text-muted);font-size:.82rem">Sem datas de admissão/desligamento suficientes.</div>';
  }

  // ── Ranking por loja
  const tbF = document.getElementById('tv-tb-filial');
  if(tbF){
    const rows = porFilial.slice().sort(byDeslig);
    tbF.innerHTML = rows.length ? rows.map((g,i)=>`<tr style="cursor:pointer" onclick="tvFiltrarPor('filial','${_tvJs(g.chave)}')" title="Filtrar por esta loja">
      <td>${i+1}</td><td><strong>${_tvEsc(funcFilialLabel(g.chave))}</strong></td>
      <td style="text-align:center">${g.ativos}</td>
      <td style="text-align:center;color:var(--danger);font-weight:700">${g.deslig}</td>
      <td style="text-align:center">${g.ativos+g.deslig}</td>
      <td style="text-align:center">${_tvTaxaPill(g.taxa)}</td>
      <td style="text-align:center">${_tvTempoTxt(g.tempoMedio)}</td></tr>`).join('')
      : '<tr><td colspan="7" style="text-align:center;padding:20px;color:var(--text-muted)">Sem dados.</td></tr>';
  }

  // ── Ranking por setor (com a loja onde esse setor mais perde gente)
  const tbS = document.getElementById('tv-tb-setor');
  if(tbS){
    const rows = porSetor.slice().sort(byDeslig);
    tbS.innerHTML = rows.length ? rows.map((g,i)=>{
      const dsSet = deslig.filter(f=>_tvSetor(f)===g.chave);
      const cont = {}; dsSet.forEach(f=>{ const k=String(f.filial||'—'); cont[k]=(cont[k]||0)+1; });
      const pior = Object.entries(cont).sort((a,b)=>b[1]-a[1])[0];
      return `<tr style="cursor:pointer" onclick="tvFiltrarPor('setor','${_tvJs(g.chave)}')" title="Filtrar por este setor">
        <td>${i+1}</td><td><strong>${_tvEsc(g.chave)}</strong></td>
        <td style="text-align:center">${g.ativos}</td>
        <td style="text-align:center;color:var(--danger);font-weight:700">${g.deslig}</td>
        <td style="text-align:center">${_tvTaxaPill(g.taxa)}</td>
        <td>${pior?`${_tvEsc(funcFilialLabel(pior[0]))} <span style="color:var(--text-muted)">(${pior[1]})</span>`:'—'}</td>
        <td style="text-align:center">${_tvTempoTxt(g.tempoMedio)}</td></tr>`;
    }).join('') : '<tr><td colspan="7" style="text-align:center;padding:20px;color:var(--text-muted)">Sem dados.</td></tr>';
  }

  // ── Listagem dos desligados
  const tbL = document.getElementById('tv-tb-lista');
  if(tbL){
    const o = _tvListaOrdem, dir = o.asc?1:-1;
    const val = f => o.col==='desligadoEm' ? (_tvData(f.desligadoEm)||0)*1
      : o.col==='admissao' ? (_tvData(f.admissao)||0)*1
      : o.col==='tempo' ? (_tvMeses(f)??-1)
      : o.col==='filial' ? funcFilialLabel(f.filial)
      : o.col==='secao' ? _tvSetor(f) : o.col==='cargo' ? _tvFuncao(f) : String(f[o.col]||'');
    const lista = deslig.slice().sort((a,b)=>{ const x=val(a), y=val(b); return (typeof x==='number' ? x-y : String(x).localeCompare(String(y)))*dir; });
    tbL.innerHTML = lista.length ? lista.slice(0,500).map(f=>`<tr>
      <td style="font-family:'DM Mono',monospace;font-size:.8rem">${_tvEsc(f.matricula)}</td>
      <td>${_tvEsc(f.nome)}</td>
      <td>${_tvEsc(funcFilialLabel(f.filial))}</td>
      <td>${_tvEsc(_tvSetor(f))}</td>
      <td>${_tvEsc(_tvFuncao(f))}</td>
      <td>${_tvFmt(f.admissao)}</td>
      <td>${_tvFmt(f.desligadoEm)}</td>
      <td>${_tvTempoTxt(_tvMeses(f))}</td></tr>`).join('')
      + (lista.length>500?`<tr><td colspan="8" style="text-align:center;color:var(--text-muted);font-size:.8rem">…mostrando 500 de ${lista.length}. Use "Exportar Excel" para a lista completa.</td></tr>`:'')
      : '<tr><td colspan="8" style="text-align:center;padding:20px;color:var(--text-muted)">Nenhum desligamento com esses filtros.</td></tr>';
    const lbl = document.getElementById('tv-count-label'); if(lbl) lbl.textContent = `${lista.length} desligamento(s)`;
    document.querySelectorAll('#tv-lista-head th[data-col]').forEach(th=>{
      th.classList.toggle('sort-asc', th.dataset.col===o.col && o.asc);
      th.classList.toggle('sort-desc', th.dataset.col===o.col && !o.asc);
    });
  }

  const aviso = document.getElementById('tv-aviso');
  if(aviso) aviso.style.display = DB_FUNC.length ? 'none' : '';
}

function _tvTaxaPill(t){
  const cor = t>=30 ? '#ef4444' : t>=15 ? '#f59e0b' : '#10b981';
  return `<span style="display:inline-block;min-width:52px;background:${cor}1a;color:${cor};border:1px solid ${cor}55;padding:2px 8px;border-radius:20px;font-size:.78rem;font-weight:700">${t.toFixed(1)}%</span>`;
}

// ══════════════════════════════════════════
// EXPORTAÇÃO
// ══════════════════════════════════════════
function exportTurnoverExcel(){
  if(typeof XLSX === 'undefined'){ alert('Biblioteca de exportação ainda carregando. Tente novamente em instantes.'); return; }
  const { ativos, deslig } = _tvFiltrar();
  const pct = t => +t.toFixed(1);
  const lojas = _tvAgrupar(ativos, deslig, f=>String(f.filial||'—')).sort((a,b)=>b.deslig-a.deslig).map(g=>({
    'Loja/Filial': funcFilialLabel(g.chave), 'Ativos': g.ativos, 'Desligados': g.deslig,
    'Total': g.ativos+g.deslig, 'Turnover %': pct(g.taxa), 'Tempo médio de casa (meses)': g.tempoMedio ?? ''
  }));
  const setores = _tvAgrupar(ativos, deslig, _tvSetor).sort((a,b)=>b.deslig-a.deslig).map(g=>({
    'Setor': g.chave, 'Ativos': g.ativos, 'Desligados': g.deslig,
    'Total': g.ativos+g.deslig, 'Turnover %': pct(g.taxa), 'Tempo médio de casa (meses)': g.tempoMedio ?? ''
  }));
  const funcoes = _tvAgrupar(ativos, deslig, _tvFuncao).sort((a,b)=>b.deslig-a.deslig).map(g=>({
    'Função': g.chave, 'Ativos': g.ativos, 'Desligados': g.deslig, 'Turnover %': pct(g.taxa)
  }));
  const lista = deslig.map(f=>({
    'Matrícula': f.matricula, 'Nome': f.nome, 'Loja/Filial': funcFilialLabel(f.filial),
    'Setor': _tvSetor(f), 'Função': _tvFuncao(f), 'Admissão': _tvFmt(f.admissao),
    'Desligamento (registro)': _tvFmt(f.desligadoEm), 'Tempo de casa (meses)': _tvMeses(f) ?? ''
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lojas), 'Turnover por Loja');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(setores), 'Turnover por Setor');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(funcoes), 'Turnover por Função');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lista), 'Desligados');
  XLSX.writeFile(wb, `relatorio_turnover_${new Date().toISOString().split('T')[0]}.xlsx`);
  if(typeof auditLog==='function') auditLog('export','funcionarios',`Relatório de turnover exportado (${deslig.length} desligados)`);
}
