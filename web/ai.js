import { enhanceFields } from './math-editor.js'
import { formula } from './materials.js'
import { $, $$, esc, request, gradeText, classes, modal, icon, countTasks, levels, toast } from './ui.js'
import { buildTest } from './builder.js'

let chat, pending
export function clearAssistant(){
  pending?.abort()
  pending=null
  chat=null
}

function errorText(scope,message=''){
  const details=$('#ai-diagnostic',scope)
  if(details){details.hidden=true;details.open=false}
  const p=$('.error',scope)
  p.hidden=!message
  p.textContent=message
}

function connection(cfg){
  const provider=cfg.providers.find(p=>p.id===cfg.active)
  return provider?provider.name+' · '+cfg.models[cfg.active]:'Сервис не выбран'
}

const dollars=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:8})
const modelSort=new Intl.Collator('en',{numeric:true,sensitivity:'base'})
const modelPlural=new Intl.PluralRules('ru')

function usageText(usage,catalog,model){
  if(!usage)return 'Сервис не сообщил расход токенов'
  const {input,output,cost}=usage
  const rates=catalog?.models?.[model]||catalog?.models?.[model.replace(/-\d{4}-\d{2}-\d{2}$|-\d{8}$/,'')]
  const rate=rates?.filter(t=>(t.over||0)<=input).sort((a,b)=>(b.over||0)-(a.over||0))[0]
  let price='Цена неизвестна'
  if(Number.isFinite(cost))price=dollars.format(cost)
  else if(rate)price='≈ '+dollars.format((input*rate.input+output*rate.output)/1e6)
  return 'Вход '+input.toLocaleString('ru-RU')+' · выход '+output.toLocaleString('ru-RU')+' токенов · '+price
}

function diagnostic(form,err,provider,model){
  errorText(form,err.message)
  const d=err.diagnostic||{}
  const details=$('#ai-diagnostic',form)
  const text=[provider+' · '+model,d.status?'HTTP '+d.status:err.status?'HTTP сервера '+err.status:'Нет ответа HTTP',d.code||'local_request',err.message].join('\n')
  $('pre',details).textContent=text
  details.hidden=false
  const copy=$('button',details)
  copy.textContent='Копировать диагностику'
  copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(text);copy.textContent='Скопировано'}
    catch{window.getSelection().selectAllChildren($('pre',details));copy.textContent='Нажмите Ctrl+C'}
  }
}

function modelPicker(form,cfg){
  const {provider,key,model,customModel}=form.elements
  const status=$('#ai-link',form),check=$('#ai-check',form),submit=$('[type=submit]',form)
  const prices=$('#model-cost',form),hint=$('#model-hint',form)
  let catalogRequest,probe,timer
  let catalog,accountModels,preferred,checking=false,rejected=false,loading=false
  function stop(){
    clearTimeout(timer)
    probe?.abort()
    catalogRequest?.abort()
  }
  function selectedID(){
    return model.value==='@custom'?customModel.value.trim():model.value
  }
  function canCheck(){return !!(key.value.trim()||cfg.models[provider.value])}
  function link(state,message){
    status.dataset.state=state
    status.textContent=message
    checking=state==='loading'
    rejected=state==='invalid'
    check.disabled=checking||!canCheck()
    submit.disabled=checking||rejected||!canCheck()
  }
  function displayPrice(){
    const id=selectedID()
    const router=provider.value==='openrouter'
    const source=router?'OpenRouter':'Models.dev'
    const href=router?'https://openrouter.ai/models':'https://models.dev/'
    const items=catalog?.models||{}
    const base=router?id:id.replace(/-\d{4}-\d{2}-\d{2}$|-\d{8}$/,'')
    const exact=Object.hasOwn(items,id)
    const rates=exact?items[id]:Object.hasOwn(items,base)?items[base]:null
    const rate=rates?.[0]
    const value=n=>Number.isFinite(n)?dollars.format(n):'—'
    let note=loading?'Загружаю цены…':!catalog?'Справочник временно недоступен':!rate?'Для этой модели нет опубликованной цены':!exact?'Ориентир по '+base:'Базовый тариф'
    if(catalog?.stale)note+=' · из кеша'
    const date=catalog?new Date(catalog.fetched).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'}):''
    prices.innerHTML=`<div class="line cost-head"><span>USD за 1 млн токенов</span>
      <a href="${href}" target="_blank" rel="noreferrer" title="${date?'Загружено '+esc(date):''}">${source} ${icon('up',14)}</a></div>
      <div class="cost-grid">
        <div><span>${icon('download',16)} Вход</span><strong>${value(rate?.input)}</strong></div>
        <div><span>${icon('upload',16)} Выход</span><strong>${value(rate?.output)}</strong></div>
      </div>
      <small>${esc(note)}${catalog?.stale?' · '+esc(date):''}</small>
      ${(rates||[]).slice(1).map(t=>`<small>Для контекста от ${t.over.toLocaleString('ru-RU')} токенов · ${value(t.input)} / ${value(t.output)}</small>`).join('')}`
  }
  function pick(){
    const custom=model.value==='@custom'
    customModel.hidden=!custom
    customModel.required=custom
    customModel.disabled=!custom
    const id=selectedID()
    hint.textContent=accountModels&&!accountModels.includes(id)&&id?'Эта модель отсутствует в списке по ключу. Проверьте доступ.':''
    hint.hidden=!hint.textContent
    displayPrice()
  }
  function options(){
    const manual=model.value==='@custom'
    const names=(accountModels??Object.keys(catalog?.models||{})).slice().sort(modelSort.compare)
    const ids=Array.from(new Set([preferred,...names].filter(Boolean)))
    model.innerHTML=ids.map(id=>`<option value="${esc(id)}">${esc(id)}</option>`).join('')+'<option value="@custom">Указать вручную…</option>'
    model.value=manual?'@custom':preferred
    pick()
  }
  async function pricesForProvider(){
    const ctrl=new AbortController()
    catalogRequest=ctrl
    const id=provider.value
    loading=true
    displayPrice()
    try{
      const data=await request('teacher/ai/catalog?provider='+encodeURIComponent(id),'GET',undefined,ctrl.signal)
      if(!ctrl.signal.aborted)catalog=data
    }catch{
      if(!ctrl.signal.aborted)catalog=null
    }finally{
      if(!ctrl.signal.aborted&&form.isConnected){loading=false;options()}
    }
  }
  async function verify(){
    clearTimeout(timer)
    probe?.abort()
    if(!canCheck()){link('idle','Введите ключ для проверки');return}
    const ctrl=new AbortController()
    probe=ctrl
    link('loading','Проверяю подключение…')
    try{
      const result=await request('teacher/ai/check','POST',{provider:provider.value,key:key.value.trim()},ctrl.signal)
      if(ctrl.signal.aborted||!form.isConnected)return
      accountModels=result.models??null
      options()
      const n=accountModels?.length??0
      const word={one:'модель',few:'модели',many:'моделей'}[modelPlural.select(n)]
      link('ok',accountModels?`Подключено · ${n} ${word}`:'Подключено · ключ принят')
    }catch(err){
      if(ctrl.signal.aborted||!form.isConnected)return
      accountModels=null
      options()
      link(err.status===400?'invalid':'error',err.message)
    }
  }
  function selectProvider(){
    stop()
    const id=provider.value,saved=cfg.models[id]
    preferred=saved||cfg.providers.find(p=>p.id===id).defaultModel
    key.value=''
    key.required=!saved
    key.placeholder=saved?'Сохранён · можно заменить':id==='openai'?'Вставьте полный Secret Key':'Вставьте ключ сервиса'
    $('#openai-key-help',form).hidden=id!=='openai'
    $('#forget-key',form).hidden=!saved
    model.replaceChildren()
    customModel.value=''
    catalog=null
    accountModels=null
    errorText(form)
    options()
    pricesForProvider()
    if(saved)verify()
    else link('idle','Введите ключ для проверки')
  }
  key.oninput=()=>{
    clearTimeout(timer)
    probe?.abort()
    accountModels=null
    options()
    errorText(form)
    if(!canCheck()){link('idle','Введите ключ для проверки');return}
    link('loading','Проверяю подключение…')
    timer=setTimeout(verify,850)
  }
  check.onclick=()=>{
    if(!catalog&&!loading)pricesForProvider()
    verify()
  }
  model.onchange=()=>{
    if(model.value!=='@custom')preferred=model.value
    pick()
    if(model.value==='@custom')customModel.focus()
  }
  customModel.oninput=pick
  provider.onchange=selectProvider
  selectProvider()
  return {stop,selectedID}
}

export function aiSettings(back){
  const dlg=modal('Настройки ИИ',`<form class="entry-form" id="ai-settings" method="dialog" autocomplete="off">
    <div class="settings-body"></div>
    <p role="alert" class="error" hidden></p>
    <div class="actions">
      ${back?'<button class="btn subtle" type="button" id="ai-back">К чату</button>':''}
      <button class="btn primary" type="submit" disabled>Сохранить</button>
    </div>
  </form>`)
  dlg.scrollTop=0
  const form=$('#ai-settings',dlg)
  let cfg,picker
  if(back)$('#ai-back').onclick=()=>{picker?.stop();back()}
  function show(settings){
    picker?.stop()
    cfg=settings
    $('.settings-body',form).innerHTML=`
      <label>Сервис<select name="provider" required>
        ${cfg.providers.map(p=>`<option value="${p.id}" ${p.id===cfg.active?'selected':''}>${esc(p.name)}${cfg.models[p.id]?' · настроен':''}</option>`).join('')}
      </select></label>
      <label class="key-field">Ключ API<input name="key" type="password" maxlength="4096" spellcheck="false" autocomplete="new-password" aria-describedby="ai-link"></label>
      <small id="openai-key-help" hidden>Скопируйте Secret Key при <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener noreferrer">создании ключа OpenAI</a>. Tracking ID служит только для учёта.</small>
      <div class="line ai-network">
        <small id="ai-link" role="status"></small>
        <button id="ai-check" type="button">${icon('retry',15)} Проверить</button>
      </div>
      <label>Модель<select name="model" required></select>
        <input name="customModel" aria-label="Идентификатор модели" placeholder="Идентификатор модели" maxlength="160" spellcheck="false" autocomplete="off" hidden>
      </label>
      <small id="model-hint" hidden></small>
      <section id="model-cost" aria-label="Стоимость модели" aria-live="polite"></section>
      <div class="line key-note">
        <small>${cfg.persistent?'Ключ защищён Windows и хранится отдельно от базы.':'Ключ хранится до остановки сервера.'}</small>
        <button id="forget-key" type="button">Удалить ключ</button>
      </div>`
    const {provider}=form.elements
    picker=modelPicker(form,cfg)
    $('#forget-key',form).onclick=async()=>{
      if(!confirm('Удалить ключ выбранного сервиса на этом компьютере?'))return
      await save('DELETE',{provider:provider.value})
    }
  }
  async function save(method,body){
    form.inert=true
    errorText(form)
    try{
      const saved=await request('teacher/ai/settings',method,body)
      if(!form.isConnected||!dlg.open)return
      picker?.stop()
      if(method==='DELETE'){show(saved);toast('Ключ удалён');return}
      form.reset()
      form.remove()
      if(back)back()
      else dlg.close()
      toast('Настройки ИИ сохранены')
    }catch(err){errorText(form,err.message)}
    finally{form.inert=false}
  }
  form.onsubmit=e=>{
    e.preventDefault()
    if(!picker||form.inert||$('[type=submit]',form).disabled)return
    const {provider,key}=form.elements
    save('PUT',{provider:provider.value,model:picker.selectedID(),key:key.value.trim()})
  }
  dlg.addEventListener('close',()=>{picker?.stop();form.remove()},{once:true})
  request('teacher/ai/settings').then(cfg=>{if(form.isConnected)show(cfg)}).catch(err=>errorText(form,err.message))
}

function startChat(grade,subject){
  return {grade,subject,title:'',prompt:'',history:[],draft:null}
}

export function openAssistant(grade,subject,onSave){
  if(!chat||chat.origin!==grade||!classes.some(c=>c.id===chat.grade)){
    chat={...startChat(grade,subject),origin:grade}
  }
  const state=chat
  const dlg=modal('Тест с ИИ',`<form id="assistant" method="dialog" autocomplete="off">
    <div class="line ai-bar">
      <small id="ai-model">Загрузка…</small>
      <button type="button" id="ai-setup">${icon('adjust',17)} Настройки ИИ</button>
    </div>
    <div class="ai-fields">
      <label>Класс<select name="grade" required>
        ${classes.map(c=>`<option value="${c.id}" ${c.id===state.grade?'selected':''}>${esc(gradeText(c.id))}</option>`).join('')}
      </select></label>
      <label>Предмет<select name="subject" required disabled></select></label>
      <label>Название теста<input name="title" maxlength="160" list="ai-titles" value="${esc(state.title)}" placeholder="Придумает ИИ"></label>
      <datalist id="ai-titles"><option value="Самостоятельная работа"></option><option value="Контрольная работа"></option><option value="Итоговый тест"></option></datalist>
    </div>
    <div id="ai-history" role="log" aria-label="Переписка"></div>
    <div id="ai-draft"></div>
    <small id="ai-usage" role="status" hidden></small>
    <label class="ai-prompt">Сообщение для ИИ<textarea name="prompt" maxlength="12000" rows="4" required placeholder="Например, 12 заданий на силу трения. Начни с трёх вопросов с выбором ответа, закончи двумя сложными задачами.">${esc(state.prompt)}</textarea></label>
    <p class="error" role="alert" hidden></p>
    <details id="ai-diagnostic" hidden><summary>Подробнее об ошибке</summary><pre></pre><button type="button" class="btn subtle">Копировать диагностику</button></details>
    <small class="ai-hint">Сервис получит класс, предмет, название, диалог и черновик. Не указывайте личные данные. Запросы могут быть платными.</small>
    <div class="line ai-bottom">
      <button type="button" id="ai-clear">${icon('retry',17)} Новый диалог</button>
      <span role="status" id="ai-status"></span>
      <button type="button" id="ai-stop" class="btn subtle" hidden>Остановить</button>
      <button type="submit" class="btn primary" disabled></button>
    </div>
  </form>`)
  dlg.scrollTop=0
  const form=$('#assistant',dlg)
  const {grade:room,subject:course,title,prompt}=form.elements
  enhanceFields(form)
  const send=$('[type=submit]',form),stop=$('#ai-stop',form),log=$('#ai-history',form)
  const setup=$('#ai-setup',form)
  let cfg,subjects=[],version=0
  function refresh(){
    send.disabled=!cfg?.active||!course.value||course.disabled
    send.innerHTML=(state.history.length?'Отправить':'Составить тест')+icon('arrow',18)
    $('#ai-clear',form).hidden=!(state.history.length||state.prompt||state.title)
  }
  function render(){
    log.innerHTML=state.history.map(t=>`<p class="sent">${formula(t.prompt)}</p><p>${formula(t.reply)}<small class="turn-cost">${esc(t.cost)}</small></p>`).join('')
    const meter=$('#ai-usage',form)
    meter.hidden=!state.lastCost
    meter.textContent=state.lastCost||''
    log.scrollTop=log.scrollHeight
    const el=$('#ai-draft',form)
    const a=state.draft
    const bad=state.issues?.filter(Boolean).length||0
    el.innerHTML=a?`<section class="ai-card">
      <div class="line"><div><small>${countTasks(a.questions.length)}</small><h3>${esc(state.title.trim()||a.title)}</h3></div>
      <button class="btn subtle" type="button" id="ai-edit">${icon('edit',16)} В редактор</button></div>
      ${bad?`<p class="issue">Нужно проверить заданий — ${bad}</p><button type="button" class="btn subtle" id="ai-fix">Исправить с помощью ИИ</button>`:''}
      <details><summary>Задания и решения</summary>
      ${a.note?`<p>${formula(a.note)}</p>`:''}
      ${(a.theory||[]).map(t=>`<h4>${formula(t.title)}</h4><p>${formula(t.text)}</p>`).join('')}
      ${a.questions.map((q,i)=>`<article class="${state.issues[i]?'needs-fix':''}">${state.issues[i]?`<p class="issue">${esc(state.issues[i])}</p>`:''}<small>${i+1} · ${formula(q.topic)} · ${levels[q.level]}</small>
        <p>${formula(q.text)}</p>${q.options?`<ol>${q.options.map(x=>`<li>${formula(x)}</li>`).join('')}</ol>`:''}
        <b>${formula(q.answer,q.format==='math')} ${esc(q.unit)}</b><p>${formula(q.solution)}</p></article>`).join('')}
      </details>
      <small>Проверьте ответы. Опубликовать тест можно в редакторе.</small>
      <small class="archive-path">${esc(state.archive)}</small>
    </section>`:''
    if(a&&bad)$('#ai-fix',el).onclick=()=>generate(true)
    if(a)$('#ai-edit',el).onclick=()=>{
      buildTest(state.grade,subjects,state.subject,onSave,{...a,questions:a.questions.map((q,i)=>({...q,issue:state.issues[i]})),title:state.title.trim()||a.title})
    }
    refresh()
  }
  function reset(){
    if(state.history.length&&!confirm('Очистить переписку и черновик из этого чата?'))return false
    state.history=[]
    state.receipt=null
    state.lastCost=''
    state.draft=null
    state.issues=[]
    state.archive=""
    errorText(form)
    return true
  }
  async function loadSubjects(){
    const v=++version
    course.disabled=true
    course.innerHTML='<option value="">Загрузка…</option>'
    refresh()
    try{
      const list=await request('teacher/classes/'+state.grade+'/subjects')
      if(v!==version||!form.isConnected)return
      subjects=list
      const selected=list.find(s=>s.id===state.subject)||(list.length===1?list[0]:null)
      state.subject=selected?.id||''
      course.innerHTML=`<option value="">${list.length?'Выберите предмет':'Нет предметов'}</option>`+
        list.map(s=>`<option value="${esc(s.id)}" ${s.id===state.subject?'selected':''}>${esc(s.name)}</option>`).join('')
      course.disabled=!list.length
      if(!list.length)errorText(form,'Сначала включите предмет для этого класса в разделе «Предметы».')
      refresh()
    }catch(err){if(v===version)errorText(form,err.message)}
  }
  function busy(on){
    for(const el of $$('button,input,select,textarea',form))if(el!==stop)el.disabled=on
    prompt.syncView()
    send.hidden=on
    stop.hidden=!on
    $('#ai-status',form).textContent=on?'ИИ готовит ответ…':''
    refresh()
  }
  setup.onclick=()=>aiSettings(()=>openAssistant(grade,subject,onSave))
  $('#ai-clear',form).onclick=()=>{
    if(!reset())return
    state.prompt=prompt.value='';prompt.syncView()
    state.title=title.value=''
    render()
    prompt.focus()
  }
  room.onchange=()=>{
    if(!reset()){room.value=state.grade;return}
    state.grade=Number(room.value)
    state.subject=''
    render()
    loadSubjects()
  }
  course.onchange=()=>{
    if(!reset()){course.value=state.subject;return}
    state.subject=course.value
    render()
  }
  title.oninput=()=>{
    state.title=title.value
    const h=$('.ai-card h3',form)
    if(h)h.textContent=state.title.trim()||state.draft.title
    refresh()
  }
  prompt.oninput=()=>{state.prompt=prompt.value;refresh()}
  prompt.onkeydown=e=>{
    if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!send.disabled){e.preventDefault();form.requestSubmit()}
  }
  stop.onclick=()=>pending?.abort()
  dlg.addEventListener('close',()=>{if(form.isConnected)pending?.abort()},{once:true})
  form.onsubmit=e=>{e.preventDefault();generate(false)}
  async function generate(fix){
    if(pending||send.disabled)return
    const indices=(state.issues||[]).flatMap((v,i)=>v?[i]:[])
    if(!fix&&indices.length){errorText(form,'Сначала исправьте отмеченные задания в редакторе или с помощью ИИ.');return}
    if(!fix&&!prompt.value.trim()){errorText(form,'Опишите, что нужно составить.');prompt.focus();return}
    const controller=new AbortController()
    pending=controller
    const message=fix?`Исправь задания из repair с учётом reason. Верни тест ровно из ${indices.length} заданий в том же порядке, сохрани темы и сложность.`:prompt.value.trim()
    const provider=cfg.active, model=cfg.models[provider]
    const pricing=request('teacher/ai/catalog?provider='+encodeURIComponent(provider)).catch(()=>null)
    function receipt(usage,turn){
      const storeCost=catalog=>{
        const cost=usageText(usage,catalog,model)
        if(turn)turn.cost=cost
        if(state.receipt!==controller)return
        state.lastCost=model+' · '+cost
        const meter=$('#ai-usage',form)
        meter.textContent=state.lastCost
        meter.hidden=false
        if(turn&&log.lastElementChild?.querySelector('small'))log.lastElementChild.querySelector('small').textContent=cost
      }
      state.receipt=controller
      storeCost(null)
      pricing.then(storeCost)
    }
    state.receipt=controller
    state.lastCost=''
    $('#ai-usage',form).hidden=true
    errorText(form)
    busy(true)
    try{
      const res=await request('teacher/ai/generate','POST',{
        provider:cfg.active,model:cfg.models[cfg.active],grade:state.grade,subject:state.subject,
        title:state.title.trim(),prompt:message,repair:fix?indices.map(i=>({question:state.draft.questions[i],reason:state.issues[i]})):undefined,history:fix?[]:state.history.slice(-10).map(({prompt,reply})=>({prompt,reply})),draft:fix?null:state.draft
      },controller.signal)
      if(!form.isConnected||controller.signal.aborted)return
      const turn={prompt:fix?'Исправить задания № '+indices.map(i=>i+1).join(', '):message,reply:res.message}
      state.history.push(turn)
      receipt(res.usage,turn)
      state.archive=res.archive
      if(fix){
        if(res.draft?.questions.length!==indices.length){
          render()
          errorText(form,'ИИ вернул другое количество заданий. Черновик сохранён.')
          return
        }
        indices.forEach((i,j)=>{
          state.draft.questions[i]=res.draft.questions[j]
          state.issues[i]=res.issues[j]
        })
        const seen=new Set(state.draft.questions.filter((_,i)=>!indices.includes(i)).map(q=>q.text.trim().toLowerCase()))
        for(const i of indices){
          const key=state.draft.questions[i].text.trim().toLowerCase()
          if(seen.has(key))state.issues[i]='Повтор условия'
          seen.add(key)
        }
        state.draft.mode=6
      }else{
        if(res.draft){state.draft=res.draft;state.issues=res.issues||[]}
        state.prompt=prompt.value='';prompt.syncView()
      }
      prompt.placeholder='Напишите, что изменить или уточнить'
      prompt.syncView()
      render()
    }catch(err){
      if(err.diagnostic?.usage)receipt(err.diagnostic.usage)
      if(controller.signal.aborted)errorText(form,err.message)
      else diagnostic(form,err,provider,model)
    }finally{
      if(pending===controller)pending=null
      if(form.isConnected){busy(false);if(dlg.open)prompt.focus({preventScroll:true})}
    }
  }
  render()
  loadSubjects()
  request('teacher/ai/settings').then(data=>{
    if(!form.isConnected)return
    cfg=data
    $('#ai-model',form).textContent=connection(cfg)
    if(!cfg.active)setup.classList.add('needs-key')
    refresh()
  }).catch(err=>errorText(form,err.message))
}
