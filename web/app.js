import { $, $$, esc, request, icon, pixels, sprite, pencil, levels, classes, refreshClasses, gradeText, countTasks, dateText, toast, confirmBox } from './ui.js'

const app = $('#app')
const digits = [
  ['.#####.','##...##','##...##','##...##','##...##','##...##','##...##','##...##','.#####.'],
  ['..##.','.###.','####.','..##.','..##.','..##.','..##.','..##.','#####'],
  ['.#####.','##...##','.....##','....##.','...##..','..##...','.##....','##.....','#######'],
  ['######.','.....##','.....##','....##.','..####.','.....##','.....##','.....##','######.'],
  ['....##.','...###.','..####.','.##.##.','##..##.','#######','....##.','....##.','....##.'],
  ['#######','##.....','##.....','######.','.....##','.....##','.....##','##...##','.#####.'],
  ['..####.','.##....','##.....','######.','##...##','##...##','##...##','##...##','.#####.'],
  ['#######','.....##','....##.','...##..','..##...','..##...','..##...','..##...','..##...'],
  ['.#####.','##...##','##...##','##...##','.#####.','##...##','##...##','##...##','.#####.'],
  ['.#####.','##...##','##...##','##...##','.######','.....##','.....##','....##.','.####..']
]
const sectionLetters = {
  А:['..###..','.##.##.','##...##','##...##','#######','##...##','##...##','##...##','##...##'],
  Б:['#######','##.....','##.....','######.','##...##','##...##','##...##','##...##','######.'],
  В:['######.','##...##','##...##','##...##','######.','##...##','##...##','##...##','######.'],
  Г:['#######','##.....','##.....','##.....','##.....','##.....','##.....','##.....','##.....'],
  Д:['...#####.','..##..##.','..##..##.','..##..##.','..##..##.','.##...##.','#########','##.....##','##.....##'],
  Е:['#######','##.....','##.....','##.....','######.','##.....','##.....','##.....','#######']
}
const pixelNumber = n => [...String(n)].map(d => pixels(digits[d]||sectionLetters[d], 'digit')).join('')
const arrow = pixels(['.######','....###','...####','..##.##','.##..##','##...##','#......'], 'pixel-arrow')
const subjectsArt = {
  physics: ['.......####..','......####...','.....####....','....####.....','...####......','..#####......','.###########.','.....######..','.....#####...','....#####....','....####.....','...###.......','...##........','..#..........'],
  cs: ['.#############.','##...........##','##...........##','##..##...##..##','##..##...##..##','##...........##','##...#####...##','##...........##','.#############.','......###......','...#########...'],
  algebra: ['##.......##','.##.....##.','..##...##..','...##.##...','....###....','....###....','...##.##...','..##...##..','.##.....##.','##.......##'],
  geometry:['..........##','.........###','........####','.......##.##','......##..##','.....##...##','....##....##','...##.....##','..##...#####','.##....##.##','############','############']
}

let route = {}
let editor = null
let nav = 0
let token = Math.random().toString(36).slice(2)
const pathFor = (person,work) => `students/${person}/works/${work}`
const render = (title, page, html) => {
  document.title=title
  document.body.dataset.page=page
  app.innerHTML=html
  window.scrollTo(0,0)
}
function profile(student) {
  return `<button class="profile" data-home title="Сменить ученика">
    <span><strong>${esc(student.name)}</strong><small>${esc(gradeText(student.grade))}</small></span>
    ${icon('exit',18)}<span class="sr">Сменить ученика</span></button>`
}
const header = (student,label) => `<header class="line"><button class="back" data-back>${icon('back')}<span>${esc(label)}</span></button>${profile(student)}</header>`
function home() {
  render('Выберите класс','home',`<section class="home">
    <div class="mascot">${sprite()}</div>
    <h1>Выберите класс</h1>
    <div class="grade-grid">${classes.map(({id,name})=>`<button class="tile grade" aria-label="${esc(gradeText(id))}" data-grade="${id}">
      ${/^\d{1,2}[АБВГДЕ]?$/.test(name)?`<span class="number">${pixelNumber(name)}</span>`:
        `<span class="section-name ${name.length>4?'long':''}">${esc(name)}</span>`}${arrow}</button>`).join('')}</div>
  </section>`)
}
function roster(grade,students) {
  students.sort((a,b)=>a.name.localeCompare(b.name,'ru'))
  render('Кто вы?','roster',`<section class="roster">
    <header class="line"><button class="back" data-back>${icon('back')} Классы</button>
      <span class="class-name">${esc(gradeText(grade))}</span></header>
    <h1>Кто вы?</h1>
    ${students.length>8?`<label class="search">${icon('search')}<input type="search" placeholder="Найти по имени" aria-label="Поиск по имени" maxlength="120"></label>`:''}
    <div class="names">${students.map((s,i)=>`<button class="tile name" data-person="${esc(s.id)}">
      ${sprite(i)}<span>${esc(s.name)}</span>${icon('arrow',24)}</button>`).join('')}</div>
    ${students.length ? '<p class="empty" hidden>Совпадений нет</p>':'<p class="empty">В этом классе пока нет учеников.</p>'}
  </section>`)
  const input=$('.search input')
  if (input) input.oninput=()=>{
    let count=0
    const clean=s=>s.toLocaleLowerCase('ru').replaceAll('ё','е')
    const words=clean(input.value.trim()).split(/\s+/)
    $$('.name').forEach((el,i)=>{
      el.hidden=!words.every(w=>clean(students[i].name).includes(w))
      if(!el.hidden)count++
    })
    $('.empty').hidden=count>0
  }
}
function subjectList(d) {
  const cards=d.subjects.map((s,i)=>`<button class="tile subject" data-subject="${esc(s.id)}">
    ${subjectsArt[s.id]?pixels(subjectsArt[s.id],'subject-art'):sprite(i)}
    <span>${esc(s.name)}</span>${arrow}</button>`)
  render('Предметы','subjects',`<section class="page">${header(d.student,'Ученики')}
    <h1>Предметы</h1><div class="subject-grid">${cards.join('')}</div>
    ${cards.length?'':'<p class="empty">Для этого класса пока нет предметов.</p>'}</section>`)
}
function workList(d,subject) {
  const available=[],completed=[]
  for(const w of d.works.filter(w=>w.subject===subject.id)) {
    const p=d.progress.find(p=>p.work===w.id)
    const done=!!p?.submitted
    const info=done?`${p.correct} из ${w.total} верно · ${dateText(p.submitted)}`
      :p?`Решено ${p.filled} из ${w.total} · ${levels[w.mode]}`:`${countTasks(w.total)} · ${levels[w.mode]}`
    const card=`<button class="tile work" data-work="${esc(w.id)}">
      <span class="work-meta"><strong>${esc(w.title)}</strong><small>${info}</small></span>
      ${done?pencil(p.mark):`<span class="start">${p?'Продолжить':'Начать'} ${icon('arrow')}</span>`}
    </button>`
    const list=done?completed:available
    list.push(card)
  }
  render(subject.name,'works',`<section class="page">${header(d.student,'Предметы')}
    <h1>${esc(subject.name)}</h1><div class="group">
    <h2>Доступные задачи</h2>${available.join('')||'<p class="empty">Новых работ пока нет.</p>'}
    </div><div class="group"><h2>Выполненные задачи</h2>
    ${completed.join('')||'<p class="empty">Здесь появятся сданные работы.</p>'}</div></section>`)
}
function result(student, subject, data, p) {
  const n=data.questions.length
  const percent=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:1,roundingMode:'floor'}).format(p.correct*100/n)
  render('Результат','result',`<section class="page">${header(student,subject.name)}
    <div class="tile report">
      ${pencil(p.mark)}
      <h1>Работа сдана</h1>
      <p>${esc(data.title)}</p>
      <strong>${p.correct} из ${n} верно <span>·</span> ${percent}%</strong>
      <button class="btn primary" data-back>К списку работ ${icon('arrow')}</button>
    </div></section>`)
}

async function navigate(next, how='push') {
  if(editor?.submitting) return
  const current=++nav
  $('#modal').close()
  app.setAttribute('aria-busy','true')
  app.inert=true
  try {
    if(editor && !(await editor.flush())) {
      if(how==='pop') history.pushState({token,route},'')
      return
    }
    if(current!==nav)return
    let draw
    if(!next.grade) {
      await refreshClasses()
      draw=home
    }
    else if(!next.person){
      const people=await request('classes/'+next.grade)
      draw=()=>roster(next.grade,people)
    } else {
      const d=await request('students/'+next.person)
      const s=d.subjects.find(s=>s.id===next.subject)
      if(!s) draw=()=>subjectList(d)
      else if(!next.work) draw=()=>workList(d,s)
      else {
        const data=await request(pathFor(next.person,next.work))
        draw=()=>data.attempt.submitted?result(d.student,s,data,data.attempt):exercise(d.student,s,data)
      }
    }
    if(current!==nav)return
    editor=null
    route=next
    if(!next.grade) token=Math.random().toString(36).slice(2)
    if(how!=='pop')history[how==='push'?'pushState':'replaceState']({token,route},'')
    draw()
  } catch(error) {
    if(current!==nav)return
    if(error.status===404) {
      editor=null
      route={}
      history.replaceState({token,route},'')
      home()
    } else if(!classes.length){
      render('Подключение','home','<section class="home"><p class="empty">Не удалось загрузить классы.</p><button class="btn primary" data-home>Повторить</button></section>')
    } else if(how==='pop')history.pushState({token,route},'')
    toast(error.message)
  } finally {
    if(current===nav){
      app.removeAttribute('aria-busy')
      app.inert=false
      if(!editor || !editor.dirty())app.focus({preventScroll:true})
    }
  }
}

app.addEventListener('click',e=>{
  const b=e.target.closest('button')
  if(!b||b.disabled)return
  const d=b.dataset
  if('home'in d)navigate({},'replace')
  else if('back'in d && route.grade)history.back()
  else if(d.grade)navigate({grade:+d.grade})
  else if(d.person)navigate({grade:route.grade,person:d.person})
  else if(d.subject)navigate({...route,subject:d.subject})
  else if(d.work)navigate({...route,work:d.work})
})
window.addEventListener('popstate',e=>navigate(e.state?.token===token?e.state.route:{},'pop'))
window.addEventListener('pageshow',e=>{if(e.persisted)navigate({},'replace')})
window.addEventListener('beforeunload',e=>{
  if(editor?.dirty()){
    editor.flush()
    e.preventDefault()
    e.returnValue=true
  }
})
document.addEventListener('visibilitychange',()=>{if(document.hidden)editor?.flush()})
window.addEventListener('online',()=>editor?.flush())

function exercise(student,subject,data) {
  const {questions,attempt}=data
  const n=questions.length
  const answers=attempt.answers.slice()
  let {position,revision}=attempt
  let version=0, saved=0, timer=0, pending=null, blocked=false
  const url=pathFor(student.id,route.work)
  render(data.title,'exercise',`<section class="paper">
    ${header(student,subject.name)}
    <h1>${esc(data.title)}</h1>
    <div class="workspace">
      <section class="tile problem">
        <div id="question"></div>
        <div class="actions steps">
          <button class="btn subtle prev">${icon('back')} Назад</button>
          <button class="btn primary next"></button>
        </div>
      </section>
      <aside class="tile navigator">
        <div class="line"><h2>Задачи</h2><span id="answered"></span></div>
        <div class="jump">${questions.map((_,i)=>`<button data-jump="${i}">${i+1}</button>`).join('')}</div>
        <button class="btn subtle finish">Сдать работу ${icon('check')}</button>
        <button class="save-status" type="button" aria-live="polite" disabled></button>
      </aside>
    </div></section>`)
  const status=$('.save-status')
  const state=(msg,retry=false)=>{
    status.textContent=msg
    status.disabled=!retry
    if(retry && window.innerWidth<800)status.scrollIntoView({block:'nearest'})
  }
  const formatOK=(q,s)=>q.format==='text'||q.options||!s.trim()||/^[+−-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(s.trim())
  const invalid=()=>questions.findIndex((q,i)=>!formatOK(q,answers[i]))
  const filled=()=>answers.filter(a=>a.trim()).length
  function updateMap() {
    $('#answered').textContent=filled()+' / '+n
    $$('.jump button').forEach((b,i)=>{
      b.classList.toggle('filled',!!answers[i].trim())
      b.classList.toggle('active',i===position)
      b.setAttribute('aria-current',i===position?'step':'false')
      b.setAttribute('aria-label',`Задача ${i+1}${answers[i].trim()?', есть ответ':''}`)
    })
  }
  function changed(delay=440){
    version++
    updateMap()
    clearTimeout(timer)
    if(!blocked){
      state('Сохранение…')
      timer=setTimeout(()=>flush(),delay)
    }
  }
  async function flush() {
    clearTimeout(timer)
    if(pending)return pending
    if(blocked){toast('Откройте сохранённую версию работы.');status.scrollIntoView({block:'nearest'});return false}
    if(saved===version)return true
    if(invalid()!==-1){
      state('Нужно ввести число')
      $('.answer')?.setAttribute('aria-invalid','true')
      $('.answer')?.scrollIntoView({block:'nearest'})
      return false
    }
    pending=(async()=>{
      try {
        while(saved!==version) {
          if(invalid()!==-1){state('Нужно ввести число');return false}
          const v=version
          const p=await request(url,'PUT',{answers,position,revision,submit:false})
          revision=p.revision
          saved=v
        }
        state('Сохранено')
        return true
      } catch(error) {
        blocked=error.status===409
        state(blocked?'Открыть версию с сервера':'Не сохранено · Повторить',true)
        toast(error.message)
        return false
      } finally {pending=null}
    })()
    return pending
  }
  editor={flush,dirty:()=>version!==saved||!!pending,submitting:false}
  status.onclick=()=>{
    if(blocked)confirmBox('Обновить работу?','Несохранённые изменения этой вкладки будут потеряны.','Открыть',async()=>{
      const old=editor
      editor=null
      await navigate(route,'replace')
      if(!editor&&$('.paper'))editor=old
    })
    else flush()
  }
  state(revision?'Сохранено':'')
  function draw() {
    const q=questions[position]
    $('#question').innerHTML=`<div class="line question-top">
        <span>Задача ${position+1} из ${n}</span>
        <span class="level l${q.level}">${levels[q.level]}</span>
      </div>
      <h2 tabindex="-1">${esc(q.topic)}</h2>
      <p class="question-text">${esc(q.text)}</p>
      ${data.note?`<p class="note">${esc(data.note)}</p>`:''}
      ${q.options?`<fieldset class="choices"><legend class="sr">Выберите ответ</legend>
        ${q.options.map((o,i)=>`<label><input type="radio" name="choice" value="${i}" ${answers[position]===o?'checked':''}><span>${esc(o)}</span></label>`).join('')}
        </fieldset>`:`<label class="answer-field"><span class="sr">Ваш ответ ${esc(q.unit)}</span>
        <input class="answer" inputmode="${q.format==='text'?'text':'decimal'}" autocomplete="off" placeholder="Ваш ответ" maxlength="${q.format==='text'?'250':'48'}" value="${esc(answers[position])}">
        <span>${esc(q.unit)}</span></label>
        <span class="format-hint">Введите число, например 2,5</span>`}`
    $$('.choices input').forEach(el=>el.onchange=()=>{
      answers[position]=q.options[+el.value]
      changed(0)
    })
    const input=$('.answer')
    if(input){
      input.oninput=()=>{
        answers[position]=input.value
        input.removeAttribute('aria-invalid')
        changed()
      }
      input.onkeydown=e=>{if(e.key==='Enter')$('.next').click()}
    }
    $('.prev').disabled=position===0
    $('.next').innerHTML=position===n-1?'Сдать работу '+icon('check'):'Дальше '+icon('arrow')
    $('.finish').hidden=position===n-1
    updateMap()
  }
  function validAnswer() {
    if(invalid()===-1)return true
    $('.answer')?.setAttribute('aria-invalid','true')
    $('.answer')?.focus()
    return false
  }
  function jump(i){
    if(i===position||!validAnswer()||i<0||i>=n)return
    position=i
    draw()
    changed(0)
    $('#question h2').focus({preventScroll:true})
    if(window.innerWidth<800||$('.problem').getBoundingClientRect().top<0)
      $('.problem').scrollIntoView({block:'start'})
  }
  function finish(){
    if(blocked){status.click();return}
    if(!validAnswer())return
    const blank=n-filled()
    const dialog=confirmBox('Сдать работу?',blank
      ?`Пропущено ${blank} из ${n}. Пропуски считаются ошибками. После сдачи ответы нельзя изменить.`
      :'Вы ответили на все вопросы. После сдачи только учитель сможет вернуть работу на доработку.',
      'Сдать',async()=>{
        if(!editor||editor.submitting)return
        editor.submitting=true
        $('.paper').inert=true
        try {
          if(!await flush())return
          const p=await request(url,'PUT',{answers,position,revision,submit:true})
          editor=null
          result(student,subject,data,p)
        } catch(error) {
          if(error.status===409){
            blocked=true
            state('Открыть версию с сервера',true)
          }
          throw error
        } finally {
          if(editor)editor.submitting=false
          if($('.paper'))$('.paper').inert=false
        }
      })
    if(blank){
      $('.cancel',dialog).textContent='К пропущенным'
      $('.cancel',dialog).onclick=()=>{dialog.close();jump(answers.findIndex(s=>!s.trim()))}
    }
  }
  $$('.jump button').forEach((b,i)=>b.onclick=()=>jump(i))
  $('.prev').onclick=()=>jump(position-1)
  $('.next').onclick=()=>position===n-1?finish():jump(position+1)
  $('.finish').onclick=finish
  draw()
}

navigate({},'replace')
