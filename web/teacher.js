import { picture, theory, formula } from './materials.js'
import { buildTest, loadDraft } from './builder.js'
import { openAssistant, aiSettings, clearAssistant } from './ai.js'
import { $, $$, esc, request, login, logout, difficulty, icon, sprite, pencil, markText, levels, countTasks, dateText, classes, refreshClasses, classLabel, gradeText, toast, modal, confirmBox } from './ui.js'

const content=$('#content')
let signedIn=false, pinTimer=0
const revealed=new Set()
function lock() {
  clearAssistant()
  signedIn=false
  loadID++
  clearTimeout(pinTimer)
  revealed.clear()
  for(const dlg of document.querySelectorAll('dialog[open]'))dlg.close()
  $('#modal').replaceChildren()
  $('.console').hidden=true
  data=null
  content.replaceChildren()
  $('#gate').hidden=false
  $('#sign-in input').focus()
}
$('#sign-in').onsubmit=async e=>{
  e.preventDefault()
  const form=e.currentTarget, error=$('.error',form)
  const button=$('button',form)
  button.disabled=true
  error.hidden=true
  try {
    await login('teacher',{password:form.elements.password.value})
    form.reset()
    signedIn=true
    $('#gate').hidden=true
    $('.console').hidden=false
    await init()
  } catch(err) {
    error.textContent=err.message
    error.hidden=false
    form.elements.password.select()
  } finally {button.disabled=false}
}
$('#logout').innerHTML=icon('exit')
$('#logout').onclick=()=>{
  logout()
  lock()
}
window.addEventListener('expired',lock)
window.addEventListener('pageshow',e=>{if(e.persisted){logout();lock()}})
$('#gate h1').insertAdjacentHTML('beforebegin',sprite())
const sections = {journal:'Журнал', students:'Ученики', subjects:'Предметы', works:'Тесты'}
let workSubject=''
let grade=9, section='journal', selected='', data=null, loadID=0, busy=false
const endpoint=()=>`teacher/classes/${grade}`
const workPath=id=>'teacher/works/'+id
const subject=id=>data.subjects.find(s=>s.id===id)
const roster=()=>data.students.filter(p=>!p.archived)
const activeWork=()=>data.works.find(w=>w.id===selected)||data.works[0]
const progress=(id,work)=>data.progress.find(p=>p.work===work&&p.student===id)
const className=()=>esc(gradeText(grade))
const errorMessage=()=>'<p class="error" role="alert" hidden></p>'

function showError(err) {
  const el=$('dialog[open] .error')
  if(!el) { toast(err.message); return }
  el.hidden=false
  el.textContent=err.message
}
function select(sectionName) {
  section=sectionName
  $$('#sections [data-section]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.section===section?'true':'false'))
  if(data) draw()
}
function draw() {
  clearTimeout(pinTimer)
  revealed.clear()
  $('#delete-class').disabled=false
  if(section==='journal')journal()
  if(section==='students')students()
  if(section==='subjects')subjects()
  if(section==='works')works()
}
async function load(quiet=false) {
  if(!signedIn||!grade||(quiet&&busy))return
  const id=++loadID
  try {
    const d=await request(endpoint())
    if(id!==loadID)return
    d.students.sort((a,b)=>a.name.localeCompare(b.name,'ru'))
    setNetworks(d.networks)
    if(quiet&&(section!=='journal'||$('#modal').open||busy||JSON.stringify(data)===JSON.stringify(d)))return
    data=d
    draw()
  } catch(error) {
    if(id!==loadID)return
    $('#connection').textContent='Нет связи с сервером'
    if(!quiet) {
      content.innerHTML=`<p class="empty">${esc(error.message)}</p><button class="btn subtle retry">Повторить</button>`
      $('.retry').onclick=()=>load()
    }
  }
}
function changeGrade(g) {
  $('#delete-class').disabled=true
  clearTimeout(pinTimer)
  grade=g
  selected=''
  workSubject=''
  data=null
  $$('#grades button').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.grade===g?'true':'false'))
  content.innerHTML='<p class="empty">Загрузка…</p>'
  return load()
}
async function update(path,method,body,message){
  if(busy)return
  busy=true
  $('.console').inert=true
  try {
    const result=await request(path,method,body)
    $('#modal').close()
    await load()
    if(message)toast(typeof message==='function'?message(result):message)
  } catch(error){showError(error)}
  finally{busy=false;$('.console').inert=false}
}

function journal() {
  const w=activeWork()
  if(!w) {
    content.innerHTML=`<p class="empty">В этом классе пока нет работ.</p><button class="btn subtle" id="add-work">${icon('plus')} Создать тест</button>`
    $('#add-work').onclick=openBuilder
    return
  }
  selected=w.id
  const people=roster()
  const collected=people.filter(p=>progress(p.id,w.id)?.submitted).length
  content.innerHTML=`
    <div class="line toolbar">
      <select id="filter" aria-label="Работа">${data.works.map(item=>`<option value="${item.id}" ${selected===item.id?'selected':''}>${esc(subject(item.subject).name)} · ${esc(item.title)}</option>`).join('')}</select>
      <div class="actions">
        <button class="btn subtle" id="refresh" title="Обновить" aria-label="Обновить">${icon('retry')}</button>
        <button class="btn subtle" id="csv" ${people.length?'':'disabled'}>${icon('download')} CSV</button>
      </div>
    </div>
    <div class="line small-meta"><span>Сдали ${collected} из ${people.length}</span>
      <span>${!subject(w.subject).enabled?'Предмет скрыт':!w.published?'Работа закрыта':countTasks(w.total)}</span></div>
    <div class="results">${people.map(st=>{
      const p=progress(st.id,w.id)
      return `<div class="journal-entry">
        <button class="result-row" data-view="${st.id}" ${!p?'disabled':''}>
          <strong>${esc(st.name)}</strong>
          <span class="state">${p?.submitted?dateText(p.submitted):p?'В процессе':'Не начато'}</span>
          <span class="score">${p?.submitted?`${p.correct} из ${w.total} верно`:p?`${p.filled} из ${w.total}`:''}</span>
          <span>${p?.mark?pencil(p):''}</span>
          ${p&&!p.mark?icon('up',17):''}
        </button>
        ${p?.mark?`<button class="round danger" data-drop-mark="${st.id}" title="Удалить оценку" aria-label="Удалить оценку · ${esc(st.name)}">${icon('trash',17)}</button>`:''}
      </div>`
    }).join('')||'<p class="empty">Добавьте учеников в этот класс.</p>'}</div>`
  $('#filter').onchange=e=>{selected=e.target.value;journal()}
  $('#refresh').onclick=()=>load()
  $('#csv').onclick=()=>exportCSV(w,people)
  $$('[data-view]:enabled').forEach(b=>b.onclick=()=>review(w,people.find(p=>p.id===b.dataset.view)))
  $$('[data-drop-mark]').forEach(b=>b.onclick=()=>{
    const st=people.find(p=>p.id===b.dataset.dropMark)
    const p=progress(st.id,w.id)
    confirmBox('Удалить оценку «'+markText(p)+'»?',
      `${st.name} · «${w.title}». Оценка и ответы будут стёрты. Доступ к тесту будет таким же, как у класса.`,
      'Удалить оценку',()=>update(workPath(w.id)+'/results/'+st.id+'/mark','DELETE',{revision:p.revision},''))
  })
}

function exportCSV(w,people) {
  const rows=[['Класс','ФИО','Предмет','Работа','Отвечено','Верно','Всего','Оценка','Сдано']]
  for(const st of people){
    const p=progress(st.id,w.id)
    rows.push([classLabel(grade),st.name,subject(w.subject).name,w.title,p?.filled??0,p?.submitted?p.correct:'',w.total,markText(p),p?.submitted?new Date(p.submitted).toLocaleString('ru-RU'):''])
  }
  const cell=value=>{
    const v=String(value).replace(/^[\s]*[=+\-@]/,match=>"'"+match)
    return '"'+v.replaceAll('"','""')+'"'
  }
  const body=rows.map(row=>row.map(cell).join(';')).join('\r\n')
  const url=URL.createObjectURL(new Blob(['\ufeff',body],{type:'text/csv;charset=utf-8'}))
  const a=document.createElement('a')
  a.href=url
  a.download=`journal-${grade}-${w.id}.csv`
  a.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}

async function review(w,st) {
  const path=workPath(w.id)+(st?'/results/'+st.id:'')
  const modalTitle=st?st.name:w.title
  const el=modal(modalTitle,'<p>Загрузка…</p>')
  try {
    const result=await request(path)
    if(!el.open)return
    const a=st?result.assignment:result
    const p=result.attempt
    const answer=(q,value)=>value?formula(value,q.format==='math')+(q.unit?' '+esc(q.unit):''):'Нет ответа'
    const questions=a.questions.map((q,i)=>{
      const checked=st?(result.checks[i]?'right':'wrong'):''
      return `<details class="review-item ${checked}">
       <summary><strong>${i+1}. ${formula(q.topic)}</strong>${st?`<span>${result.checks[i]?'Верно':p.answers[i]?'Ошибка':'Пропуск'}</span>`:`<span>${levels[q.level]}</span>`}</summary>
       <p>${formula(q.text)}</p>${picture(q)}
       ${q.range?`<p>Шкала от ${q.range.min} до ${q.range.max} · шаг ${q.range.step}</p>`:''}
       ${q.options?`<ol>${q.options.map(o=>`<li>${formula(o)}</li>`).join('')}</ol>`:''}
       ${st?`<p>Ответ ученика — <b>${answer(q,p.answers[i])}</b></p>`:''}
       <p>Верный ответ — <b>${answer(q,q.answer)}</b>${q.tolerance?` ± ${q.tolerance}`:''}</p>
       ${q.solution?`<p>${formula(q.solution)}</p>`:''}
      </details>`
    }).join('')
    modal(modalTitle,`<div class="review">
      ${st?`<div class="line"><p>${esc(w.title)}<br>${p.submitted?`${p.correct} из ${w.total} верно · ${dateText(p.submitted)}`:`В процессе · ${p.filled} из ${w.total}`}</p>${p.mark?pencil(p):''}</div>`:''}
      ${a.note?`<p>${formula(a.note)}</p>`:''}
      ${p?.submitted?`<button class="btn subtle reopen">Вернуть на доработку</button>`:''}
      ${theory(a.theory)}
      ${questions}
    </div>`)
    el.scrollTop=0
    if(p?.submitted)$('.reopen').onclick=()=>{
      confirmBox('Вернуть на доработку?',`${st.name}. Оценка будет снята, ответы сохранятся. Ученик сможет продолжить, когда работа и предмет открыты.`,'Вернуть',
        ()=>update(path+'/reopen','POST',{revision:p.revision},'Работа возвращена'))
    }
  } catch(error){el.close();toast(error.message)}
}

function studentForm(st) {
  const el=modal(st?'Изменить имя':'Добавить учеников',`<form id="names">
    <label>${st?className():className()+' · Каждое имя с новой строки'}
      ${st?`<input name="name" maxlength="120" value="${esc(st.name)}" required>`:'<textarea name="name" rows="6" placeholder="Фамилия Имя Отчество" required></textarea>'}
    </label>${errorMessage()}
    <div class="actions"><button type="submit" class="btn primary">${st?'Сохранить':'Добавить'}</button></div>
  </form>`)
  const form=$('#names',el)
  form.elements.name.focus()
  form.onsubmit=e=>{
    e.preventDefault()
    const name=form.elements.name.value.trim()
    if(st)update(endpoint()+'/students/'+st.id,'PATCH',{name,archived:!!st.archived},'Имя изменено')
    else {
      const names=name.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
      update(endpoint()+'/students','POST',{names},r=>`Добавлено ${r.added} из ${names.length}${r.added<names.length?'. Повторы пропущены.':''}`)
    }
  }
}

function updatePins(){
  const timer=$('#pin-clock')
  if(!timer || !signedIn)return
  clearTimeout(pinTimer)
  const codes=$$('[data-code]')
  const hide=()=>codes.forEach(el=>el.textContent='••••••')
  if(document.hidden){hide();return}
  const start=performance.now()
  request(endpoint()+'/pins').then(result=>{
    if(!timer.isConnected)return
    const expires=start+result.remaining
    function tick(){
      if(!timer.isConnected)return
      if(document.hidden){hide();return}
      const left=expires-performance.now()
      if(left<=0){hide();timer.textContent='Обновление…';updatePins();return}
      timer.textContent='Новые PIN через '+Math.ceil(left/1000)+' с'
      timer.classList.toggle('soon',left<10000)
      for(const el of codes){
        const pin=result.codes[el.dataset.code]
        const display=revealed.has(el.dataset.code)?(pin||'—'):'••••••'
        if(el.textContent!==display)el.textContent=display
      }
      pinTimer=setTimeout(tick,Math.min(1000,left))
    }
    tick()
    $$('[data-reveal]').forEach(btn=>btn.onclick=()=>{
      const id=btn.dataset.reveal
      if(revealed.has(id))revealed.delete(id)
      else revealed.add(id)
      btn.setAttribute('aria-pressed',String(revealed.has(id)))
      btn.title=revealed.has(id)?'Скрыть PIN':'Показать PIN'
      btn.innerHTML=icon(revealed.has(id)?'hide':'eye',18)
      clearTimeout(pinTimer)
      tick()
    })
  }).catch(()=>{
    if(!timer.isConnected)return
    hide()
    timer.textContent='Нет связи'
    pinTimer=setTimeout(updatePins,3000)
  })
}
document.addEventListener('visibilitychange',updatePins)

function students() {
  const archived=data.students.filter(p=>p.archived)
  function row(st) {
    return `<div class="line person-row"><span>${esc(st.name)}</span>
      ${st.archived?'':`<div class="person-pin"><code data-code="${st.id}">••••••</code><button class="round" data-reveal="${st.id}" title="Показать PIN" aria-pressed="false" aria-label="PIN · ${esc(st.name)}">${icon('eye',18)}</button></div>`}
      <div class="actions"><button class="round" data-edit="${st.id}" title="Изменить" aria-label="Изменить имя">${icon('edit',17)}</button>
      <button class="round danger" data-remove-student="${st.id}" title="Удалить ученика" aria-label="Удалить ученика ${esc(st.name)}">${icon('trash',17)}</button>
      <button class="round" data-archive="${st.id}" title="${st.archived?'Восстановить':'В архив'}" aria-label="${st.archived?'Восстановить':'В архив'}">${icon(st.archived?'retry':'archive',17)}</button></div></div>`
  }
  content.innerHTML=`<div class="line toolbar"><h2>${className()} · ${roster().length}</h2>
    <button class="btn primary" id="add">${icon('plus')} Добавить</button></div>
    ${roster().length?'<div class="line small-meta pin-info"><span>Личный PIN</span><span id="pin-clock">Обновление…</span></div>':''}
    ${roster().map(row).join('')||'<p class="empty">В этом классе пока нет учеников.</p>'}
    ${archived.length?`<details class="archive"><summary>Архив · ${archived.length}</summary>${archived.map(row).join('')}</details>`:''}`
  updatePins()
  const byID=id=>data.students.find(p=>p.id===id)
  $('#add').onclick=()=>studentForm()
  $$('[data-edit]').forEach(b=>b.onclick=()=>studentForm(byID(b.dataset.edit)))
  $$('[data-remove-student]').forEach(b=>b.onclick=()=>{
    const st=byID(b.dataset.removeStudent)
    confirmBox('Удалить ученика?',`${st.name}. Будут удалены все ответы и оценки этого ученика. Для временного скрытия используйте архив.`,'Удалить',()=>update(endpoint()+'/students/'+st.id,'DELETE',{},'Ученик удалён'))
  })
  $$('[data-archive]').forEach(b=>b.onclick=()=>{
    const st=byID(b.dataset.archive)
    const action=()=>update(endpoint()+'/students/'+st.id,'PATCH',{name:st.name,archived:!st.archived},st.archived?'Ученик восстановлен':'Ученик в архиве')
    if(st.archived)action()
    else confirmBox('Перенести в архив?',`${st.name}. Имя исчезнет из списка. Работы и оценки сохранятся и вернутся при восстановлении.`,'В архив',action)
  })
}

const presets={
  'физика':'physics','информатика':'cs','физическая культура':'pe','физкультура':'pe','алгебра':'algebra',
  'геометрия':'geometry','математика':'math','русский язык':'russian','литература':'literature','история':'history',
  'география':'geography','биология':'biology','химия':'chemistry','английский язык':'english','обществознание':'social-studies'
}
function suggestCode(name){
  const text=name.trim().toLowerCase()
  const latin=['a','b','v','g','d','e','yo','zh','z','i','y','k','l','m','n','o','p','r','s','t','u','f','kh','ts','ch','sh','shch','','y','','e','yu','ya']
  return Object.hasOwn(presets,text)?presets[text]:[...text].map(c=>latin['абвгдеёжзийклмнопрстуфхцчшщъыьэюя'.indexOf(c)]??c).join('')
    .replace(/[^a-z0-9]+/g,'-').slice(0,64).replace(/^-|-$/g,'')
}
function subjectForm(s) {
  const el=modal(s?'Изменить предмет':'Добавить предмет',`<form class="entry-form" id="subject-form">
    <p>${className()}</p>
    <label>Название предмета<input name="name" list="examples" value="${esc(s?.name)}" placeholder="Например, Физическая культура" required maxlength="60" autocomplete="off"></label>
    <datalist id="examples">${Object.keys(presets).map(key=>`<option value="${key[0].toUpperCase()+key.slice(1)}"></option>`).join('')}</datalist>
    <label>Код на английском<input name="code" required value="${esc(s?.id)}" placeholder="Например, pe" autocomplete="off" pattern="[a-zA-Z0-9][a-zA-Z0-9_\\-]{0,63}" maxlength="64"></label>
    <small class="hint">Используется при импорте тестов. Латиница, цифры, дефис или подчёркивание.</small>
    ${s?`<label class="switch"><input type="checkbox" name="enabled" ${s.enabled?'checked':''}>Показывать ученикам</label>`:''}
    ${errorMessage()}
    <div class="actions"><button class="btn primary">${s?'Сохранить':'Добавить предмет'}</button></div>
  </form>`)
  const form=$('#subject-form',el)
  const fields=form.elements
  if(!s){
    let auto=true
    fields.name.oninput=()=>{if(auto)fields.code.value=suggestCode(fields.name.value)}
    fields.code.oninput=()=>{auto=!fields.code.value}
  }
  fields.name.focus()
  form.onsubmit=e=>{
    e.preventDefault()
    const value={name:fields.name.value.trim(),id:fields.code.value.trim(),enabled:s?fields.enabled.checked:true}
    update(endpoint()+'/subjects'+(s?'/'+s.id:''),s?'PATCH':'POST',value,s?'Предмет изменён':'Предмет добавлен')
  }
}
function subjects() {
  content.innerHTML=`<div class="line toolbar"><h2>Предметы · ${className()}</h2>
    <button class="btn primary" id="new-subject">${icon('plus')} Добавить</button></div>
    ${data.subjects.map(s=>`<div class="line subject-row">
      <div><h3>${esc(s.name)}</h3><code>${esc(s.id)}</code>${s.enabled?'':'<small>Скрыт</small>'}</div>
      <div class="actions">
        <button class="round" data-subject-edit="${s.id}" title="Изменить предмет" aria-label="Изменить предмет ${esc(s.name)}">${icon('edit',17)}</button>
        <button class="round danger" data-subject-delete="${s.id}" title="Удалить из класса" aria-label="Удалить из класса ${esc(s.name)}">${icon('trash',17)}</button>
      </div>
    </div>`).join('')||'<p class="empty">У этого класса пока нет предметов.</p>'}
    <p class="hint">Код класса для импорта JSON — ${grade}.</p>`
  $('#new-subject').onclick=()=>subjectForm()
  $$('[data-subject-edit]').forEach(b=>b.onclick=()=>subjectForm(subject(b.dataset.subjectEdit)))
  $$('[data-subject-delete]').forEach(b=>b.onclick=()=>{
    const s=subject(b.dataset.subjectDelete)
    const n=data.works.filter(w=>w.subject===s.id).length
    const warning=n?`Будут удалены тесты (${n}), ответы и оценки. Чтобы сохранить их, скройте предмет в настройках.`:'Другие классы не изменятся.'
    confirmBox('Удалить предмет?',`${gradeText(grade)} · ${s.name}. ${warning}`,'Удалить',()=>update(endpoint()+'/subjects/'+s.id,'DELETE',{},'Предмет удалён'))
  })
}
function copyWork(w){
  const rooms=classes.filter(c=>c.id!==grade)
  const current=subject(w.subject)
  const el=modal('Дублировать тест',`<form id="copy-work">
    <p><strong>${esc(w.title)}</strong><br>Копии будут без ответов учеников и оценок.</p>
    <div class="copy-list">${rooms.map(c=>`<div class="copy-room">
      <label><input type="checkbox" value="${c.id}"> ${esc(gradeText(c.id))}</label>
      <select hidden disabled aria-label="Предмет для класса ${esc(c.name)}"></select>
    </div>`).join('')||'<p>Сначала добавьте ещё один класс.</p>'}</div>
    <label class="copy-access"><input type="checkbox" name="published" ${w.published?'checked':''}> Сразу открыть копии ученикам</label>
    ${errorMessage()}<div class="actions"><button class="btn primary" disabled>Дублировать</button></div>
  </form>`)
  const form=$('#copy-work',el), submit=$('button',form)
  const selected=()=>$$('.copy-room input:checked',form).map(input=>({grade:+input.value,subject:input.parentElement.nextElementSibling.value}))
  function refresh(){
    const targets=selected()
    submit.disabled=!targets.length||targets.some(t=>!t.subject)
    submit.textContent='Дублировать'+(targets.length?' · '+targets.length:'')
  }
  for(const row of $$('.copy-room',form)){
    const check=$('input',row), list=$('select',row)
    list.onchange=refresh
    check.onchange=async()=>{
      list.hidden=!check.checked
      refresh()
      if(!check.checked||list.options.length)return
      list.add(new Option('Загрузка…',''))
      try{
        const items=await request('teacher/classes/'+check.value+'/subjects')
        const match=items.find(s=>s.name===current.name)||items.find(s=>s.id===w.subject)
        list.replaceChildren(new Option(items.length?'Выберите предмет':'Сначала добавьте предмет',''))
        for(const s of items)list.add(new Option(s.name,s.id))
        list.value=match?.id||''
        list.disabled=!items.length
      }catch(err){
        list.replaceChildren()
        check.checked=false
        list.hidden=true
        if(form.isConnected)showError(err)
      }
      refresh()
    }
  }
  form.onsubmit=e=>{
    e.preventDefault()
    if(submit.disabled)return
    const targets=selected()
    update(workPath(w.id)+'/copy','POST',{targets,published:form.elements.published.checked},'Создано копий — '+targets.length)
  }
}

function renameWork(w){
  const el=modal('Переименовать тест',`<form class="entry-form" id="rename">
    <label>Название теста<input name="title" maxlength="160" value="${esc(w.title)}" required></label>
    ${errorMessage()}<div class="actions"><button class="btn primary">Сохранить</button></div>
  </form>`)
  const form=$('#rename',el)
  form.elements.title.select()
  form.onsubmit=e=>{
    e.preventDefault()
    update(workPath(w.id),'PATCH',{title:form.elements.title.value},'Тест переименован')
  }
}
function removeClass(){
  const id=grade
  confirmBox('Удалить класс?',`${gradeText(id)}. Безвозвратно удалятся ученики (${data.students.length}), предметы (${data.subjects.length}), тесты (${data.works.length}) и все ответы с оценками.`,'Удалить класс',async()=>{
    await request(endpoint(),'DELETE',{})
    try{sessionStorage.removeItem('test-draft-'+id)}catch{}
    grade=0
    await init()
    toast('Класс удалён')
  })
}

async function published(a){
  if(!signedIn)return
  if(a.id.startsWith('ai-'))clearAssistant()
  if(grade!==a.grade)await changeGrade(a.grade)
  else await load()
  selected=a.id
  workSubject=a.subject
  select('works')
  toast('Тест опубликован · '+gradeText(a.grade))
}
function openBuilder(){
  const enabled=data.subjects.filter(s=>s.enabled)
  if(!enabled.length){select('subjects');toast('Сначала добавьте предмет для этого класса.');return}
  buildTest(grade,enabled,workSubject || (enabled.length===1?enabled[0].id:''),published)
}

function works() {
  const choices=data.subjects.filter(s=>s.enabled || data.works.some(w=>w.subject===s.id))
  if(!choices.some(s=>s.id===workSubject))workSubject=''
  const workList=data.works.filter(w=>!workSubject || w.subject===workSubject)
  content.innerHTML=`<div class="line toolbar test-bar">
    <select id="work-subject" aria-label="Фильтр по предмету"><option value="">Все предметы</option>
    ${choices.map(s=>`<option value="${s.id}" ${s.id===workSubject?'selected':''}>${esc(s.name)}</option>`).join('')}</select>
    <div class="actions">
      <button id="ai-create" class="btn subtle">${icon('chat')} Тест с ИИ</button>
      <button id="import" class="btn subtle">${icon('upload')} Загрузить JSON</button>
      <button id="create-test" class="btn primary">${icon('plus')} ${loadDraft(grade)?'Продолжить тест':'Создать тест'}</button>
    </div>
    <input type="file" accept=".json,application/json" id="file" hidden>
  </div>
  ${workList.map(w=>`<div class="line work-row">
    <div><h3>${esc(w.title)}</h3><p>${esc(subject(w.subject).name)} · ${countTasks(w.total)}${difficulty(w)}</p>
    <small>${!subject(w.subject).enabled?'Предмет скрыт':w.published?'Доступен':'Закрыт'}</small></div>
    <div class="actions"><button class="btn subtle" data-review="${w.id}">${icon('book')} Решения</button>
      <button class="btn subtle" data-publish="${w.id}">${w.published?'Закрыть':'Открыть'}</button>
      <button class="round" data-copy-work="${w.id}" title="Дублировать в другие классы" aria-label="Дублировать тест ${esc(w.title)}">${icon('copy',18)}</button>
      <button class="round" data-rename="${w.id}" title="Переименовать тест" aria-label="Переименовать тест ${esc(w.title)}">${icon('edit',17)}</button>
      <button class="round danger" data-delete-work="${w.id}" title="Удалить тест" aria-label="Удалить тест ${esc(w.title)}">${icon('trash',17)}</button></div>
  </div>`).join('')||'<p class="empty">Работ пока нет.</p>'}
  `
  $$('[data-copy-work]').forEach(b=>b.onclick=()=>copyWork(data.works.find(w=>w.id===b.dataset.copyWork)))
  $$('[data-rename]').forEach(b=>b.onclick=()=>renameWork(data.works.find(w=>w.id===b.dataset.rename)))
  $$('[data-delete-work]').forEach(b=>b.onclick=()=>{
    const w=data.works.find(w=>w.id===b.dataset.deleteWork)
    const count=data.progress.filter(p=>p.work===w.id).length
    confirmBox('Удалить тест?',`«${w.title}». Удалятся все попытки (${count}) и оценки. Чтобы сохранить их, закройте тест.`,'Удалить',()=>update(workPath(w.id),'DELETE',{},'Тест удалён'))
  })
  $$('[data-review]').forEach(b=>b.onclick=()=>review(data.works.find(w=>w.id===b.dataset.review)))
  $$('[data-publish]').forEach(b=>b.onclick=()=>{
    const w=data.works.find(w=>w.id===b.dataset.publish)
    const change=()=>update(workPath(w.id),'PATCH',{published:!w.published},w.published?'Работа закрыта':'Работа открыта')
    if(!w.published)change()
    else confirmBox('Закрыть работу?','Ученики не смогут сохранить новые ответы или сдать работу до повторного открытия.','Закрыть работу',change)
  })
  $('#work-subject').onchange=e=>{workSubject=e.target.value;works()}
  $('#create-test').onclick=openBuilder
  $('#ai-create').onclick=()=>openAssistant(grade,workSubject,published)
  $('#modal').onclose=()=>{
    const btn=$('#create-test')
    if(btn)btn.innerHTML=icon('plus')+(loadDraft(grade)?' Продолжить тест':' Создать тест')
  }
  $('#import').onclick=()=>$('#file').click()
  $('#file').onchange=async e=>{
    const file=e.target.files[0]
    e.target.value=''
    if(!file)return
    try{
      if(file.size>12*1048576)throw new Error('Файл больше 12 МиБ')
      const a=JSON.parse(await file.text())
      if(!a?.title||!classes.some(c=>c.id===a.grade)||!Array.isArray(a.questions))throw new Error('Проверьте название, класс и список заданий')
      const room=a.grade===grade?data:await request('teacher/classes/'+a.grade)
      const sub=room.subjects.find(s=>s.id===a.subject)
      if(!sub)throw new Error('Неизвестный код предмета. Проверьте раздел «Предметы».')
      confirmBox('Загрузить работу?',`${a.title} · ${gradeText(a.grade)} · ${sub.name} · ${countTasks(a.questions.length)}. Работа сразу появится у класса, если предмет включён.`,'Загрузить',async()=>{
        const result=await request('teacher/works','POST',a)
        await changeGrade(result.grade)
        toast(result.added?'Работа загружена':'Такая работа уже есть')
      })
    }catch(error){toast(error instanceof SyntaxError?'Не удалось прочитать JSON':error.message)}
  }
}

function drawGrades(){
  $('#grades').innerHTML=classes.map(c=>`<button data-grade="${c.id}" class="${c.name.length>3?'long':''}" aria-label="${esc(gradeText(c.id))}" aria-pressed="${c.id===grade}">${esc(c.name)}</button>`).join('')+
    `<button id="new-class">${icon('plus',17)} Класс</button>`
  $$('[data-grade]').forEach(b=>b.onclick=()=>changeGrade(+b.dataset.grade))
  $('#new-class').onclick=addClass
}
function addClass(){
  const el=modal('Добавить класс',`<form id="new-room" class="entry-form">
    <label>Название класса<input name="name" required maxlength="24" placeholder="Например, 7А" autocomplete="off"></label>
    <label>Скопировать предметы из класса<select name="copyFrom">
      <option value="0">Начать без предметов</option>
      ${classes.map(c=>`<option value="${c.id}">${esc(gradeText(c.id))}</option>`).join('')}
    </select></label>${errorMessage()}
    <div class="actions"><button class="btn primary">Создать класс</button></div>
  </form>`)
  const form=$('#new-room',el)
  form.elements.name.focus()
  form.onsubmit=async e=>{
    e.preventDefault()
    const btn=$('button',form)
    btn.disabled=true
    try{
      const row=await request('teacher/classes','POST',{name:form.elements.name.value,copyFrom:+form.elements.copyFrom.value})
      await refreshClasses()
      drawGrades()
      $('#sections').hidden=false
      section='students'
      el.close()
      await changeGrade(row.id)
      select('students')
      toast('Класс добавлен')
    }catch(error){showError(error)}
    finally{btn.disabled=false}
  }
}
async function init(){
  try{
    await refreshClasses()
    if(!classes.some(c=>c.id===grade))grade=classes[0]?.id||0
    drawGrades()
    $('#sections').hidden=!grade
    if(!grade){
      data=null
      clearTimeout(pinTimer)
      content.innerHTML='<p class="empty">Добавьте первый класс.</p>'
      return
    }
    await changeGrade(grade)
  }catch(error){
    content.innerHTML='<button id="retry" class="btn subtle">Повторить загрузку классов</button>'
    $('#retry').onclick=init
    toast(error.message)
  }
}
$('#sections').innerHTML=Object.entries(sections).map(([key,title])=>`<button data-section="${key}">${title}</button>`).join('')
$$('[data-section]').forEach(b=>b.onclick=()=>{
  select(b.dataset.section)
  if(section==='journal')load(true)
})
$('#sections').insertAdjacentHTML('beforeend',`<button id="delete-class" disabled title="Удалить класс" aria-label="Удалить класс">${icon('trash',19)}</button>`)
$('#delete-class').onclick=removeClass
$('.console h1').insertAdjacentHTML('afterbegin',sprite())
$('#connect').insertAdjacentHTML('afterbegin',icon('qr'))
let networks=[], chosenAddress=''
function setNetworks(points) {
  $('#connection').textContent=points.map(p=>p.label+' · '+p.address).join('   /   ')||'Только на этом компьютере'
  if(JSON.stringify(points)===JSON.stringify(networks))return
  networks=points
  if($('dialog[open] .projector'))showBoard()
}
async function checkNetworks(){
  if(!signedIn)return
  try {setNetworks(await request('teacher/networks'))}
  catch {$('#connection').textContent='Нет связи с сервером'}
}
function showBoard(){
  const selected=networks.find(p=>p.address===chosenAddress) || networks[0]
  const buttons=networks.map(p=>`<button class="network" data-lan="${esc(p.address)}" aria-pressed="${p===selected}">${esc(p.label)}${networks.filter(v=>v.label===p.label).length>1?' · '+esc(p.address):''}</button>`).join('')
  const el=modal('Вход для учеников',`<div class="projector">${selected?`
    <div class="network-choice">${buttons}</div>
    <strong class="board-ip">${esc(selected.address)}</strong>
    <p>${selected.fallback?'Порт 80 занят. Введите адрес вместе с портом.':'Введите в адресную строку браузера'}</p>
    <img class="qr" width="360" height="360" alt="QR-код для входа">`:
    '<p>Подключитесь к Wi-Fi или включите мобильный хотспот. Адрес появится автоматически, если сервер запущен без флага -local.</p>'}</div>`)
  const img=$('.qr',el)
  if(img)request('teacher/qr.png?address='+encodeURIComponent(selected.address)).then(blob=>{
    if(!img.isConnected)return
    const url=URL.createObjectURL(blob)
    img.onload=img.onerror=()=>URL.revokeObjectURL(url)
    img.src=url
  }).catch(error=>{img.alt=error.message})
  $$('[data-lan]',el).forEach(btn=>btn.onclick=()=>{chosenAddress=btn.dataset.lan;showBoard()})
}
$('#connect').onclick=()=>{
  if(revealed.size){revealed.clear();students()}
  showBoard()
  checkNetworks()
}
setInterval(()=>{if(!document.hidden)checkNetworks()},3500)
$('#backup').insertAdjacentHTML('afterbegin',icon('save',17))
$('#ai-config').insertAdjacentHTML('afterbegin',icon('adjust',17))
$('#ai-config').onclick=()=>aiSettings()
$('#backup').onclick=async e=>{
  const btn=e.currentTarget
  btn.disabled=true
  try {
    const {name}=await request('teacher/backup','POST',{})
    modal('Копия сохранена',`<p>Файл в папке сервера</p><code>data/backups/${esc(name)}</code><p>Копия содержит имена, результаты и ключи ответов. Храните её в закрытом месте.</p>`)
  }catch(error){toast(error.message)}
  finally{btn.disabled=false}
}
select('journal')
setInterval(()=>{if(!document.hidden&&section==='journal'&&!$('#modal').open)load(true)},12000)
window.addEventListener('focus',()=>{if(section==='journal'&&!$('#modal').open)load(true)})
