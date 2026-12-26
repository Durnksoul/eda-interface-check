export function workbench(onChange) {
  const nav=document.querySelector('.work-tabs')
  const buttons=[...nav.querySelectorAll('button')]
  function select(view) {
    for (const button of buttons) button.setAttribute('aria-pressed',String(button.dataset.tab===view))
    for(const panel of document.querySelectorAll('[data-view]')) panel.hidden=!panel.dataset.view.split(' ').includes(view)
    nav.dataset.current=view
    onChange(view)
    window.scrollTo(0,0)
  }
  for(const button of buttons) button.onclick=()=>select(button.dataset.tab)
  for(const button of document.querySelectorAll('[data-goto]')) button.onclick=()=>select(button.dataset.goto)
  select(buttons[0].dataset.tab)
  return select
}
