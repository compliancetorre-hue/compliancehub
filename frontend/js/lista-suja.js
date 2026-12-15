// ============================================================
// Lista Suja do trabalho escravo (MTE) — usada pelo Due Diligence 2
// ============================================================
// Fonte oficial: "Cadastro de Empregadores que tenham submetido
// trabalhadores a condições análogas à escravidão" (Portaria
// Interministerial MTE/MDHC/MIR nº 18/2024), publicado SÓ em PDF no gov.br
// e atualizado em abril e outubro. Não existe API nem planilha.
//
// Como funciona:
//  1. O PDF é baixado pela rota /proxy da Edge Function `api` (o gov.br não
//     libera CORS). O proxy precisa devolver bytes (arrayBuffer) e ter
//     www.gov.br/trabalho-e-emprego/ na whitelist.
//  2. O pdf.js (cdnjs, com SRI) lê o texto com a posição de cada pedaço.
//     A tabela do PDF tem colunas em posições fixas; cada registro tem o ID
//     na 1ª coluna e as células de várias linhas ficam centralizadas no ID,
//     então cada pedaço de texto vai para o ID mais próximo na vertical.
//     Conferido em 15/12/2026 contra o PDF de 10/12/2026: 505 registros,
//     todos com nome e CNPJ/CPF.
//  3. A lista lida fica em memória e em localStorage por 24 h.
//
// Se o MTE mudar o layout do PDF, a leitura devolve poucos ou nenhum
// registro — nesse caso lsCarregar() FALHA (não devolve lista vazia), para
// a tela mostrar "não verificado" em vez de "nada encontrado".
// ============================================================

const LS_PDF_URL='https://www.gov.br/trabalho-e-emprego/pt-br/assuntos/inspecao-do-trabalho/areas-de-atuacao/cadastro_de_empregadores.pdf';
const LS_PAGINA_OFICIAL='https://www.gov.br/trabalho-e-emprego/pt-br/assuntos/inspecao-do-trabalho/areas-de-atuacao/cadastro_de_empregadores.pdf';
const LS_CACHE_KEY='ch_listasuja_v1';
const LS_CACHE_MS=24*60*60*1000;
const LS_MIN_REGISTROS=50; // abaixo disso a leitura do PDF quebrou
const LS_PDFJS={
  lib:{src:'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',sri:'sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e'},
  worker:{src:'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',sri:'sha384-SnzOobpRMLXZ52iJvZm/C0fYw0OQemTXzTjIsdsfMcrCtCEe9qgzxTd3RSklO5x2'},
};
// Limites das colunas (x do centro do texto, em pontos da página A4 deitada).
const LS_COLUNAS=[[50,'id'],[85,'ano'],[105,'uf'],[255,'nome'],[325,'doc'],[575,'estab'],[635,'trab'],[685,'cnae'],[750,'decisao'],[1e9,'inclusao']];

let lsPromise=null;

function _lsCarregarScript(cfg){
  return new Promise((ok,falha)=>{
    if(document.querySelector(`script[src="${cfg.src}"]`)){ok();return;}
    const s=document.createElement('script');
    s.src=cfg.src;s.integrity=cfg.sri;s.crossOrigin='anonymous';
    s.onload=()=>ok();s.onerror=()=>falha(new Error('Não foi possível carregar o leitor de PDF'));
    document.head.appendChild(s);
  });
}

async function _lsPdfjs(){
  // O worker é carregado como script normal ANTES: com globalThis.pdfjsWorker
  // presente, o pdf.js lê o PDF na própria página (sem new Worker de outra
  // origem, que a CSP do Hub bloquearia). O PDF é pequeno (~40 páginas).
  await _lsCarregarScript(LS_PDFJS.worker);
  await _lsCarregarScript(LS_PDFJS.lib);
  const lib=window.pdfjsLib;
  if(!lib)throw new Error('Leitor de PDF indisponível');
  lib.GlobalWorkerOptions.workerSrc=LS_PDFJS.worker.src;
  return lib;
}

function _lsColuna(xc){
  for(const [lim,nome] of LS_COLUNAS){if(xc<lim)return nome;}
  return 'inclusao';
}

async function _lsLerPdf(buf){
  const lib=await _lsPdfjs();
  const pdf=await lib.getDocument({data:new Uint8Array(buf),isEvalSupported:false}).promise;
  const registros=[];
  let atualizacao='';
  for(let n=1;n<=pdf.numPages;n++){
    const page=await pdf.getPage(n);
    const tc=await page.getTextContent();
    // y do pdf.js cresce para cima; convertemos para "de cima para baixo".
    const altura=page.view[3];
    const itens=tc.items.filter(i=>i.str&&i.str.trim()).map(i=>({
      x0:i.transform[4],x1:i.transform[4]+(i.width||0),y:altura-i.transform[5],t:i.str.trim(),
    }));
    if(!atualizacao){
      const cab=itens.find(i=>/Cadastro atualizado em/i.test(i.t)||/Atualiza[çc][ãa]o peri[óo]dica/i.test(i.t));
      if(cab)atualizacao=cab.t;
    }
    const ancoras=itens.filter(i=>i.x1<50&&/^\d+$/.test(i.t)).map(i=>({y:i.y,id:i.t}));
    if(!ancoras.length)continue;
    const yMin=Math.min(...ancoras.map(a=>a.y))-15,yMax=Math.max(...ancoras.map(a=>a.y))+15;
    const porId=new Map(ancoras.map(a=>[a.id,{id:a.id,_y:a.y,_p:{}}]));
    // ordem de leitura: de cima para baixo, da esquerda para a direita
    itens.sort((a,b)=>(Math.abs(a.y-b.y)>2?a.y-b.y:a.x0-b.x0));
    for(const it of itens){
      if(it.y<yMin||it.y>yMax)continue;
      const col=_lsColuna((it.x0+it.x1)/2);
      if(col==='id')continue;
      let melhor=ancoras[0];
      for(const a of ancoras){if(Math.abs(a.y-it.y)<Math.abs(melhor.y-it.y))melhor=a;}
      const r=porId.get(melhor.id);
      (r._p[col]=r._p[col]||[]).push(it.t);
    }
    porId.forEach(r=>{
      const p={};Object.keys(r._p).forEach(k=>p[k]=r._p[k].join(' ').replace(/\s+/g,' ').trim());
      const doc=(p.doc||'').match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2}/);
      if(!doc||!p.nome)return;
      registros.push({
        id:r.id,ano:p.ano||'',uf:p.uf||'',
        // MEI aparece como "41.297.068 NOME" — tira a raiz do CNPJ do nome
        nome:p.nome.replace(/^\d{2}\.\d{3}\.\d{3}\s+/,''),
        doc:doc[0],docNum:doc[0].replace(/\D/g,''),
        estab:p.estab||'',trab:p.trab||'',cnae:p.cnae||'',decisao:p.decisao||'',inclusao:p.inclusao||'',
      });
    });
  }
  return{itens:registros,atualizacao};
}

function _lsCacheLer(){
  try{
    const c=JSON.parse(localStorage.getItem(LS_CACHE_KEY)||'null');
    if(c&&Array.isArray(c.itens)&&c.itens.length>=LS_MIN_REGISTROS&&Date.now()-c.baixadoEm<LS_CACHE_MS)return c;
  }catch{}
  return null;
}

// Devolve {itens, atualizacao, baixadoEm}. Falha (rejeita) se não conseguir
// baixar ou ler — nunca devolve lista vazia como se fosse "nada encontrado".
function lsCarregar(forcar){
  if(!forcar&&lsPromise)return lsPromise;
  if(!forcar){const c=_lsCacheLer();if(c){lsPromise=Promise.resolve(c);return lsPromise;}}
  lsPromise=(async()=>{
    const tk=(typeof getAppToken==='function'?getAppToken():'');
    const r=await fetch(`${EDGE_URL}/proxy?url=${encodeURIComponent(LS_PDF_URL)}`,{headers:{'x-app-token':tk},signal:AbortSignal.timeout(30000)});
    if(!r.ok)throw new Error('HTTP '+r.status);
    const buf=await r.arrayBuffer();
    const cab=new Uint8Array(buf.slice(0,5));
    if(String.fromCharCode(...cab)!=='%PDF-')throw new Error('O endereço da Lista Suja não devolveu um PDF');
    const lido=await _lsLerPdf(buf);
    if(lido.itens.length<LS_MIN_REGISTROS)throw new Error('Leitura da Lista Suja incompleta ('+lido.itens.length+' registros) — o layout do PDF pode ter mudado');
    const res={...lido,baixadoEm:Date.now()};
    try{localStorage.setItem(LS_CACHE_KEY,JSON.stringify(res));}catch{}
    return res;
  })().catch(e=>{lsPromise=null;throw e;}); // não guarda falha
  return lsPromise;
}

// CNPJ: mesmo CNPJ = "exato"; mesma raiz (8 primeiros dígitos) = "raiz"
// (outro estabelecimento da mesma empresa). CPF: só exato.
function lsPorDocumento(lista,doc){
  const d=String(doc||'').replace(/\D/g,'');
  if(d.length!==11&&d.length!==14)return[];
  return (lista?.itens||[]).filter(i=>{
    if(i.docNum===d)return true;
    return d.length===14&&i.docNum.length===14&&i.docNum.slice(0,8)===d.slice(0,8);
  }).map(i=>({...i,_match:i.docNum===d?'exato':'raiz'}));
}

function _lsTokens(nome){
  if(typeof dd2TokensRelevantes==='function')return dd2TokensRelevantes(nome);
  const fora=new Set(['DE','DA','DO','DAS','DOS','E','LTDA','ME','EPP','EIRELI','SA','S/A']);
  return String(nome||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toUpperCase()
    .replace(/[^A-Z0-9 ]/g,' ').split(/\s+/).filter(t=>t.length>1&&!fora.has(t));
}

// Por nome (sócios do QSA). O QSA traz o CPF mascarado (***123456**): se
// houver os 6 dígitos do meio, eles TÊM de bater com o CPF da lista — isso
// separa homônimos. Sem eles, é só indício (o render avisa).
function lsPorNome(lista,nome,docMascarado){
  const alvo=_lsTokens(nome);
  if(alvo.length<2)return[];
  const meio=String(docMascarado||'').replace(/\D/g,'');
  return (lista?.itens||[]).filter(i=>{
    const tk=new Set(_lsTokens(i.nome));
    const comuns=alvo.filter(t=>tk.has(t)).length;
    if(comuns<Math.min(alvo.length,3))return false;
    if(meio.length===6&&i.docNum.length===11)return i.docNum.slice(3,9)===meio;
    return true;
  }).map(i=>({...i,_match:(meio.length===6&&i.docNum.length===11)?'nome+cpf':'nome'}));
}

function lsDataLista(lista){
  const m=String(lista?.atualizacao||'').match(/atualizado em (\d{2}\/\d{2}\/\d{4})/i);
  return m?m[1]:'';
}
