import { formula, mathPattern } from './materials.js'

const tools=[
  ['ƒx','Формула','x'],['x²','Квадрат','x^2'],['√','Корень','\\sqrt{x}'],
  ['⅓','Дробь','\\frac{1}{3}'], ...Array.from('π∠°±≤≥∞',s=>[s,s,s])
]

// Keep the source separate from KaTeX's HTML and accessibility markup.
function parts(value){
  const fragment=document.createDocumentFragment()
  let start=0
  for(const match of value.matchAll(mathPattern)){
    fragment.append(value.slice(start,match.index))
    const token=document.createElement('span')
    token.className='math-token'
    token.contentEditable='false'
    token.tabIndex=0
    token.role='button'
    token.title='Изменить формулу'
    token.dataset.source=match[0]
    token.innerHTML=formula(match[0])
    fragment.append(token)
    start=match.index+match[0].length
  }
  if(value.length>start)fragment.append(value.slice(start))
  return fragment
}

function source(node){
  if(node.nodeType===Node.TEXT_NODE)return node.data
  if(node.dataset?.source)return node.dataset.source
  if(node.nodeName==='BR')return '\n'
  return Array.from(node.childNodes,n=>
    (n.previousSibling&&/^(DIV|P)$/.test(n.nodeName)?'\n':'')+source(n)
  ).join('')
}

function editFormula(initial,apply){
  const box=document.createElement('dialog')
  box.className='formula-box'
  box.innerHTML='<form method="dialog"><strong>Формула</strong><div class="formula-inputs"></div><div class="formula-result"></div><div class="actions"><button type="button" class="btn subtle">Отмена</button><button class="btn">Готово</button></div></form>'
  const fields=box.querySelector('.formula-inputs')
  const fraction=initial.match(/^\\frac\{([^{}]+)\}\{([^{}]+)\}$/)
  const root=initial.match(/^\\sqrt\{([^{}]+)\}$/)
  const values=fraction?fraction.slice(1):[root?root[1]:initial]
  const inputs=values.map((v,i)=>{
    const input=document.createElement('input')
    input.value=v
    input.maxLength=1500
    input.required=true
    input.autocomplete='off'
    const label=document.createElement('label')
    label.append(fraction?['Числитель','Знаменатель'][i]:root?'Под корнем':'Выражение LaTeX',input)
    fields.append(label)
    return input
  })
  const result=box.querySelector('.formula-result')
  let latex
  function update(){
    const [a,b]=inputs.map(el=>el.value.trim())
    latex=fraction?'\\frac{'+a+'}{'+b+'}':root?'\\sqrt{'+a+'}':a
    result.innerHTML=formula('$'+latex+'$')
    const valid=!latex.includes('$')&&latex.length<=1500&&inputs.every(el=>el.value.trim())&&result.querySelector('.katex')
    box.querySelector('button:last-child').disabled=!valid
    if(!valid)result.textContent='Проверьте запись формулы'
  }
  fields.oninput=update
  box.querySelector('button').onclick=()=>box.close()
  box.querySelector('form').onsubmit=e=>{
    e.preventDefault()
    if(box.querySelector('button:last-child').disabled)return
    box.close()
    apply(latex)
  }
  box.onclose=()=>box.remove()
  document.body.append(box)
  update()
  box.showModal()
  inputs[0].select()
}

function enhance(field){
  if(field.syncView)return
  const wrap=document.createElement('div')
  wrap.className='math-field'
  const view=document.createElement('div')
  view.className='visual-input'
  view.role='textbox'
  view.setAttribute('aria-label',field.getAttribute('aria-label')||field.parentElement.firstChild.textContent.trim()||field.placeholder)
  const multiline=field.tagName==='TEXTAREA'
  view.setAttribute('aria-multiline',String(multiline))
  const bar=document.createElement('div')
  bar.className='math-tools'
  field.before(wrap)
  wrap.append(view,field,bar)
  const required=field.required
  let raw=false
  function button(text,title,click){
    const el=document.createElement('button')
    el.type='button'
    el.title=title
    el.textContent=text
    el.onmousedown=e=>e.preventDefault()
    el.onclick=e=>{e.preventDefault();e.stopPropagation();click()}
    bar.append(el)
    return el
  }
  const mode=button('LaTeX','Показать исходный текст',()=>{
    raw=!raw
    field.syncView()
    ;(raw?field:view).focus()
  })
  field.syncView=()=>{
    mode.textContent=raw?'Визуальный':'LaTeX'
    mode.title=raw?'Показать формулы':'Показать исходный текст'
    field.hidden=!raw
    field.required=required&&raw
    view.hidden=raw
    view.contentEditable=String(!field.disabled)
    view.dataset.placeholder=field.placeholder
    if(!raw)view.replaceChildren(parts(field.value))
  }
  field.syncView()
  field.focus=opts=>HTMLElement.prototype.focus.call(raw?field:view,opts)
  function commit(){
    let value=source(view).replace(/\u00a0/g,' ')
    if(!multiline)value=value.replace(/[\r\n]+/g,' ')
    if(value.length>field.maxLength){
      field.syncView()
      view.setAttribute('aria-invalid','true')
      return
    }
    view.removeAttribute('aria-invalid')
    field.value=value
    field.dispatchEvent(new Event('input',{bubbles:true}))
  }
  view.oninput=e=>{e.stopPropagation();commit()}
  wrap.onfocusout=()=>queueMicrotask(()=>{
    if(!raw&&!wrap.matches(':focus-within')&&!document.querySelector('.formula-box[open]'))field.syncView()
  })
  view.onclick=e=>{
    e.preventDefault()
    const token=e.target.closest('.math-token')
    if(!token||field.disabled)return
    const match=token.dataset.source.matchAll(mathPattern).next().value
    const body=match.slice(1).find(Boolean)
    editFormula(body,value=>{
      const text=match[0].replace(body,()=>value)
      token.replaceWith(parts(text))
      commit()
      view.focus()
    })
  }
  view.onkeydown=e=>{
    if(e.key!=='Enter')return
    e.preventDefault()
    if(e.target.closest('.math-token'))e.target.closest('.math-token').click()
    else if(e.ctrlKey||e.metaKey)field.onkeydown?.(e)
    else if(multiline)document.execCommand('insertText',false,'\n')
  }
  view.ondrop=e=>e.preventDefault()
  view.onpaste=e=>{
    e.preventDefault()
    const value=e.clipboardData.getData('text/plain')
    document.execCommand('insertText',false,multiline?value:value.replace(/[\r\n]+/g,' '))
  }
  view.oncopy=view.oncut=e=>{
    const sel=getSelection()
    if(!sel.rangeCount||sel.isCollapsed)return
    e.preventDefault()
    e.clipboardData.setData('text/plain',source(sel.getRangeAt(0).cloneContents()))
    if(e.type==='cut'){sel.deleteFromDocument();commit()}
  }
  for(const [symbol,title,template] of tools)button(symbol,title,()=>{
    const sel=getSelection()
    const range=!raw&&sel.rangeCount&&view.contains(sel.getRangeAt(0).commonAncestorContainer)?sel.getRangeAt(0).cloneRange():null
    const start=field.selectionStart,end=field.selectionEnd
    const selected=raw?field.value.slice(start,end):range?source(range.cloneContents()):''
    function insert(text){
      if(raw){
        field.setRangeText(text,start,end,'end')
        field.focus()
        field.dispatchEvent(new Event('input',{bubbles:true}))
        return
      }
      view.focus()
      const r=range||document.createRange()
      if(!range){r.selectNodeContents(view);r.collapse(false)}
      r.deleteContents()
      const fragment=parts(text)
      const last=fragment.lastChild
      r.insertNode(fragment)
      r.setStartAfter(last)
      r.collapse(true)
      sel.removeAllRanges()
      sel.addRange(r)
      commit()
    }
    if(template===symbol)return insert(symbol)
    const term=selected.trim().replace(/^\$|\$$/g,'')
    const initial=term?(symbol==='⅓'?'\\frac{'+term+'}{3}':symbol==='x²'?'{'+term+'}^2':template.replace('x',()=>term)):template
    if(symbol==='x²')insert('$'+initial+'$')
    else editFormula(initial,v=>insert('$'+v+'$'))
  })
}

export function enhanceFields(root){
  root.querySelectorAll('textarea[data-field],textarea[name=note],textarea[name=prompt],[data-option]').forEach(enhance)
  for(const input of root.querySelectorAll('[data-math-key]')){
    const preview=document.createElement('div')
    preview.className='math-preview'
    input.after(preview)
    const update=()=>{preview.innerHTML=formula(input.value,true)}
    input.addEventListener('input',update)
    update()
  }
}
