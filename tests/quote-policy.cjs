const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname,'../index.html'), 'utf8');
const source = html.slice(html.indexOf('    const amount ='), html.indexOf('    function App()'));
const ctx = vm.createContext({setTimeout:fn=>fn(), crypto:require('node:crypto').webcrypto});
vm.runInContext(source + '\nObject.assign(globalThis, {amount, comparable, normalizeQuote, restoreQuotes, comparison, bestUnit, originalAdjustment, calculateEdit, fetchWithBackoff})',ctx);
const sample = {id:'A', name:'가상업체', totalSupply:90000, vat:9000, total:99000,
  items:[{name:'재료',qty:2,unitPrice:50000,total:100000}]};
const q = ctx.normalizeQuote(sample);
test('분석 실패와 불일치 금액은 가격 순위에서 제외하고 원본 행은 보존',()=>{
  const failed = {...q,_analysisError:true,total:0};
  const invalid = {...q,total:500};
  const other = {...q,id:'B',totalSupply:100000,total:109000};
  const result=ctx.comparison([failed,invalid,other,q]);
  assert.equal(result.lowest,q);
  assert.equal(result.highest,other);
  assert.equal(result.ranked.length,2);
  assert.equal(result.sorted.length,4);
  assert.equal(ctx.comparison([failed,invalid]).lowest,undefined);
});
test('원 금액 문자열, 명시적 0, 할인, 수량과 단가의 곱을 구분',()=>{
  assert.equal(ctx.amount('100,000'),100000);
  for (const invalid of [null, false, Infinity, '','100,0','1천','0x100','1e4']) assert.equal(ctx.amount(invalid),null);
  const normalized = ctx.normalizeQuote({...sample,totalSupply:'90,000',items:[
    {qty:1,unitPrice:100,total:0}, {qty:1,unitPrice:100,total:-10}, {qty:1.5,unitPrice:100}]});
  assert.equal(normalized.totalSupply,90000);
  assert.deepEqual(Array.from(normalized.items,x=>x.total),[0,-10,150]);
  assert.throws(()=>ctx.normalizeQuote({...sample,items:[{name:'누락'}]}),/INVALID_ITEM/);
});
test('내용 편집 시 조정액과 면세 보존, 수량 변경 시 조정액 유지 및 세액 갱신',()=>{
  const adjustment=ctx.originalAdjustment(q);
  assert.equal(adjustment,-10000);
  const unchanged=ctx.calculateEdit(q,q.items,adjustment,null);
  assert.equal(unchanged.total,99000);
  const revised=ctx.calculateEdit(q,[{...q.items[0],qty:3,total:150000}],adjustment,null);
  assert.equal(revised.totalSupply,140000);
  assert.equal(revised.vat,14000);
  assert.equal(revised.total,154000);
  assert.equal(revised.breakdown.others,-10000);
  assert.equal(revised.breakdown.material,150000);
  const exempt=ctx.calculateEdit(q,q.items,adjustment,0);
  assert.equal(exempt.total,90000);
  assert.equal(ctx.comparable(exempt),true);
});
test('불완전한 저장본은 통째로 거부하고 중복 ID는 분리',()=>{
  for (const invalid of [[],[sample,null],[sample,{...sample,total:1}], [{...sample,items:{}}]])
    assert.throws(()=>ctx.restoreQuotes(invalid));
  const rows = ctx.restoreQuotes([sample,sample]);
  assert.notEqual(rows[0].id,rows[1].id);
  assert.equal(sample.id,'A');
  const legacy = ctx.restoreQuotes([{name:'테스트',total:0,totalSupply:0,vat:0,summary:'파일을 읽을 수 없습니다.'}]);
  assert.equal(ctx.comparable(legacy[0]),false);
});
test('다른 단위는 비교하지 않고 같은 면적 표기만 통합',()=>{
  const unit = (basis,price) => ({...q,unitRecord:{basis,price}});
  assert.equal(ctx.bestUnit([unit('kg',100),unit('m²',500)]),null);
  assert.equal(ctx.bestUnit([unit('㎡','1,200'),unit('m²','900')]).price,900);
  assert.equal(ctx.bestUnit([{...unit('kg',1),_analysisError:true}]),null);
});
test('인증 실패는 즉시 중단하고 일시적인 제한만 재시도',async()=>{
  let calls=0;
  ctx.fetch=async()=>{calls++;return {status:403,ok:false};};
  await assert.rejects(ctx.fetchWithBackoff('mock',{}),/HTTP_403/);
  assert.equal(calls,1);
  calls=0;
  ctx.fetch=async()=>++calls===1 ? {status:429,ok:false} : {status:200,ok:true};
  assert.equal((await ctx.fetchWithBackoff('mock',{})).status,200);
  assert.equal(calls,2);
});
