import { $, $$, esc, request, icon, sprite, pencil, levels, countTasks, dateText, classes, gradeText, toast, modal, confirmBox } from './ui.js'

const content=$('#content')
const sections = {journal:'Журнал', students:'Ученики', subjects:'Предметы', works:'Работы'}
let grade=9, section='journal', selected='', data=null, loadID=0, busy=false
const endpoint=()=>`teacher/classes/${grade}`
const workPath=id=>'teacher/works/'+id
const subject=id=>data.subjects.find(s=>s.id===id)
const roster=()=>data.students.filter(p=>!p.archived)
const activeWork=()=>data.works.find(w=>w.id===selected)||data.works[0]
const progress=(id,work)=>data.progress.find(p=>p.work===work&&p.student===id)
const className=()=>gradeText(grade)
const errorMessage=()=>'<p class="error" role="alert" hidden></p>'

function showError(err) {
  const el=$('dialog[open] .error')
  if(!el) { toast(err.message); return }
  el.hidden=false
  el.textContent=err.message
}
function select(sectionName) {
  section=sectionName
  $$('#sections button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.section===section?'true':'false'))
  if(data) draw()
}
function draw() {
  if(section==='journal')journal()
  if(section==='students')students()
  if(section==='subjects')subjects()
  if(section==='works')works()
}
async function load(quiet=false) {
  if(quiet&&busy)return
  const id=++loadID
  try {
    const d=await request(endpoint())
    if(id!==loadID)return
    d.students.sort((a,b)=>a.name.localeCompare(b.name,'ru'))
    $('#connection').textContent=d.lan||'Только на этом компьютере'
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
  grade=g
  selected=''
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
    toast(typeof message==='function'?message(result):message)
  } catch(error){showError(error)}
  finally{busy=false;$('.console').inert=false}
}

function journal() {
  const w=activeWork()
  if(!w) {
    content.innerHTML=`<p class="empty">В этом классе пока нет работ.</p><button class="btn subtle" id="add-work">${icon('plus')} Добавить работу</button>`
    $('#add-work').onclick=()=>select('works')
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
      return `<button class="result-row" data-view="${st.id}" ${!p?'disabled':''}>
        <strong>${esc(st.name)}</strong>
        <span class="state">${p?.submitted?dateText(p.submitted):p?'В процессе':'Не начато'}</span>
        <span class="score">${p?.submitted?`${p.correct} из ${w.total} верно`:p?`${p.filled} из ${w.total}`:''}</span>
        <span>${p?.mark?pencil(p.mark):''}</span>
        ${p?icon('up',17):''}
      </button>`
    }).join('')||'<p class="empty">Добавьте учеников в этот класс.</p>'}</div>`
  $('#filter').onchange=e=>{selected=e.target.value;journal()}
  $('#refresh').onclick=()=>load()
  $('#csv').onclick=()=>exportCSV(w,people)
  $$('[data-view]:enabled').forEach(b=>b.onclick=()=>review(w,people.find(p=>p.id===b.dataset.view)))
}

function exportCSV(w,people) {
  const rows=[['Класс','ФИО','Предмет','Работа','Отвечено','Верно','Всего','Оценка','Сдано']]
  for(const st of people){
    const p=progress(st.id,w.id)
    rows.push([grade,st.name,subject(w.subject).name,w.title,p?.filled??0,p?.submitted?p.correct:'',w.total,p?.mark||'',p?.submitted?new Date(p.submitted).toLocaleString('ru-RU'):''])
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
    const answer=(q,value)=>value?esc(value)+(q.unit?' '+esc(q.unit):''):'Нет ответа'
    const questions=a.questions.map((q,i)=>{
      const checked=st?(result.checks[i]?'right':'wrong'):''
      return `<details class="review-item ${checked}">
       <summary><strong>${i+1}. ${esc(q.topic)}</strong>${st?`<span>${result.checks[i]?'Верно':p.answers[i]?'Ошибка':'Пропуск'}</span>`:`<span>${levels[q.level]}</span>`}</summary>
       <p>${esc(q.text)}</p>
       ${q.options?`<ol>${q.options.map(o=>`<li>${esc(o)}</li>`).join('')}</ol>`:''}
       ${st?`<p>Ответ ученика — <b>${answer(q,p.answers[i])}</b></p>`:''}
       <p>Верный ответ — <b>${answer(q,q.answer)}</b>${q.tolerance?` ± ${q.tolerance}`:''}</p>
       ${q.solution?`<p>${esc(q.solution)}</p>`:''}
      </details>`
    }).join('')
    modal(modalTitle,`<div class="review">
      ${st?`<div class="line"><p>${esc(w.title)}<br>${p.submitted?`${p.correct} из ${w.total} верно · ${dateText(p.submitted)}`:`В процессе · ${p.filled} из ${w.total}`}</p>${p.mark?pencil(p.mark):''}</div>`:''}
      ${a.note?`<p>${esc(a.note)}</p>`:''}
      ${p?.submitted?'<button class="btn subtle reopen">Вернуть на доработку</button>':''}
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

function students() {
  const archived=data.students.filter(p=>p.archived)
  function row(st) {
    return `<div class="line person-row"><span>${esc(st.name)}</span>
      <div class="actions"><button class="round" data-edit="${st.id}" title="Изменить" aria-label="Изменить имя">${icon('edit',17)}</button>
      <button class="round" data-archive="${st.id}" title="${st.archived?'Восстановить':'В архив'}" aria-label="${st.archived?'Восстановить':'В архив'}">${icon(st.archived?'retry':'archive',17)}</button></div></div>`
  }
  content.innerHTML=`<div class="line toolbar"><h2>${className()} · ${roster().length}</h2>
    <button class="btn primary" id="add">${icon('plus')} Добавить</button></div>
    ${roster().map(row).join('')||'<p class="empty">В этом классе пока нет учеников.</p>'}
    ${archived.length?`<details class="archive"><summary>Архив · ${archived.length}</summary>${archived.map(row).join('')}</details>`:''}`
  const byID=id=>data.students.find(p=>p.id===id)
  $('#add').onclick=()=>studentForm()
  $$('[data-edit]').forEach(b=>b.onclick=()=>studentForm(byID(b.dataset.edit)))
  $$('[data-archive]').forEach(b=>b.onclick=()=>{
    const st=byID(b.dataset.archive)
    const action=()=>update(endpoint()+'/students/'+st.id,'PATCH',{name:st.name,archived:!st.archived},st.archived?'Ученик восстановлен':'Ученик в архиве')
    if(st.archived)action()
    else confirmBox('Перенести в архив?',`${st.name}. Имя исчезнет из списка. Работы и оценки сохранятся и вернутся при восстановлении.`,'В архив',action)
  })
}

function subjects() {
  content.innerHTML=`<form id="subjects">
    <h2>Предметы · ${className()}</h2>
    <div class="options">${data.subjects.map(s=>`<label>
      <input name="ids" type="checkbox" value="${s.id}" ${s.enabled?'checked':''}>
      <span>${esc(s.name)}<small>${s.id}</small></span></label>`).join('')}</div>
    <div class="line toolbar">
      <input name="add" placeholder="Новый предмет" aria-label="Новый предмет" maxlength="60">
      <button type="submit" class="btn primary">${icon('check')} Сохранить</button>
    </div>
    <p class="hint">Ученики видят отмеченные предметы. Для загрузки работ используйте код под названием.</p>
  </form>`
  $('#subjects').onsubmit=e=>{
    e.preventDefault()
    const fields=new FormData(e.target)
    update(endpoint()+'/subjects','PUT',{ids:fields.getAll('ids'),add:fields.get('add').trim()},'Предметы сохранены')
  }
}

function works() {
  content.innerHTML=`<div class="line toolbar">
    <h2>${className()}</h2>
    <button id="import" class="btn primary">${icon('upload')} Загрузить JSON</button>
    <input type="file" accept=".json,application/json" id="file" hidden>
  </div>
  ${data.works.map(w=>`<div class="line work-row">
    <div><h3>${esc(w.title)}</h3><p>${esc(subject(w.subject).name)} · ${countTasks(w.total)} · ${levels[w.mode]}</p>
    <small>${!subject(w.subject).enabled?'Предмет скрыт':w.published?'Доступна':'Закрыта'}</small></div>
    <div class="actions"><button class="btn subtle" data-review="${w.id}">${icon('book')} Решения</button>
      <button class="btn subtle" data-publish="${w.id}">${w.published?'Закрыть':'Открыть'}</button></div>
  </div>`).join('')||'<p class="empty">Работ пока нет.</p>'}
  <p class="hint">При загрузке класс и предмет берутся из файла. Черновики закрытых работ сохраняются.</p>`
  $$('[data-review]').forEach(b=>b.onclick=()=>review(data.works.find(w=>w.id===b.dataset.review)))
  $$('[data-publish]').forEach(b=>b.onclick=()=>{
    const w=data.works.find(w=>w.id===b.dataset.publish)
    const change=()=>update(workPath(w.id),'PATCH',{published:!w.published},w.published?'Работа закрыта':'Работа открыта')
    if(!w.published)change()
    else confirmBox('Закрыть работу?','Ученики не смогут сохранить новые ответы или сдать работу до повторного открытия.','Закрыть работу',change)
  })
  $('#import').onclick=()=>$('#file').click()
  $('#file').onchange=async e=>{
    const file=e.target.files[0]
    e.target.value=''
    if(!file)return
    try{
      if(file.size>1048576)throw new Error('Файл больше 1 МиБ')
      const a=JSON.parse(await file.text())
      if(!a?.title||!classes.includes(a.grade)||!Array.isArray(a.questions))throw new Error('Проверьте название, класс и список заданий')
      const sub=subject(a.subject)
      if(!sub)throw new Error('Неизвестный код предмета. Проверьте раздел «Предметы».')
      confirmBox('Загрузить работу?',`${a.title} · ${gradeText(a.grade)} · ${sub.name} · ${countTasks(a.questions.length)}. Работа сразу появится у класса, если предмет включён.`,'Загрузить',async()=>{
        const result=await request('teacher/works','POST',a)
        await changeGrade(result.grade)
        toast(result.added?'Работа загружена':'Такая работа уже есть')
      })
    }catch(error){toast(error instanceof SyntaxError?'Не удалось прочитать JSON':error.message)}
  }
}

$('#grades').innerHTML=classes.map(g=>`<button data-grade="${g}" aria-label="${gradeText(g)}">${g}</button>`).join('')
$$('[data-grade]').forEach(b=>b.onclick=()=>changeGrade(+b.dataset.grade))
$('#sections').innerHTML=Object.entries(sections).map(([key,title])=>`<button data-section="${key}">${title}</button>`).join('')
$$('[data-section]').forEach(b=>b.onclick=()=>select(b.dataset.section))
$('.console h1').insertAdjacentHTML('afterbegin',sprite())
$('#connect').insertAdjacentHTML('afterbegin',icon('qr'))
$('#connect').onclick=()=>{
  if(!data?.lan) {
    modal('Локальная сеть недоступна','<p>Подключите компьютер к школьной сети и перезапустите сервер без флага -local.</p>')
    return
  }
  modal('Вход для учеников',`<div class="projector">
    <img src="/api/teacher/qr.png" width="360" height="360" alt="QR-код для входа">
    <strong>${esc(data.lan)}</strong>
    <p>Подключитесь к той же сети и откройте этот адрес в браузере.</p>
  </div>`)
}
$('#backup').insertAdjacentHTML('afterbegin',icon('save',17))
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
changeGrade(grade)
setInterval(()=>{if(!document.hidden&&section==='journal'&&!$('#modal').open)load(true)},12000)
window.addEventListener('focus',()=>{if(section==='journal'&&!$('#modal').open)load(true)})
