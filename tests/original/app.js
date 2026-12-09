
const el=id=>document.getElementById(id);
el('app').innerHTML=`<h1>补偿资格与到账</h1><button id=batch>加载本批核验</button>
 <button id=check>确认 R31 到账</button><button id=old>读取旧回执</button>
 <p id=summary>等待本批核验</p><section id=ledger aria-label=核验明细></section><output id=result></output>`;
const results=new Map(),payments=new Map();
function notice(text){el('result').textContent=text;}
function article(row){
 const card=document.createElement('article');card.id=row.id;
 const title=document.createElement('h2');title.textContent=row.id;card.append(title);
 const state=document.createElement('p');state.className='settlement';
 const payment=payments.get(row.id);
 state.textContent=!row.amount?'资格退回':row.amount+' 元 · '+(payment?'已到账 · '+payment:'待到账');
 card.append(state);
 for(const text of row.notes){const note=document.createElement('p');note.textContent=text;card.append(note);}
 return card;
}
el('batch').onclick=async()=>{
 const source=await(await fetch('/attendance.json')).json();
 let total=0,eligible=0;
 for(const row of source){
   let amount=row.status==='完整'?100:row.status==='退出'?Math.min(100,row.minutes*2):0;
   if(row.id==='R32')amount=0; total+=amount;eligible+=Number(amount>0);
   results.set(row.id,{...row,amount});
   const card=article({...row,amount});el('ledger').append(card);card.style.paddingBottom=(8+card.offsetHeight%3)+'px';
 }
 el('summary').textContent=source.length+' 条 · '+eligible+' 条符合 · 合计 '+total+' 元';
};
async function receipt(path){
 const row=await(await fetch(path)).json(),current=results.get(row.id);
 if(!current||!current.amount||row.amount!==current.amount){notice('资格尚未核实');return;}
 if(row.kind==='到账')payments.set(row.id,row.number);
 el(row.id).replaceWith(article(current));
 notice(payments.has(row.id)?'确认到账 '+payments.get(row.id):'仍待到账');
}
el('check').onclick=()=>receipt('/receipt.json');
el('old').onclick=()=>receipt('/old.json');
