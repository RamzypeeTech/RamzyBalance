(() => {
  const root = document.querySelector('[data-rb-sandbox]');
  if (!root) return;
  const state = { view: 'overview', orderFilter: 'All', orderSearch: '', itemSearch: '', orders: [
    {id:'INV-1042', customer:'Ramzy Tech', type:'Credit sale', amount:234000, status:'Pending', date:'12 Dec 2026'},
    {id:'INV-1041', customer:'Ola Stores', type:'Payment received', amount:85000, status:'Paid', date:'11 Dec 2026'},
    {id:'INV-1039', customer:'Amina Foods', type:'Credit sale', amount:126500, status:'Overdue', date:'09 Dec 2026'},
    {id:'INV-1038', customer:'Bright Mart', type:'Payment received', amount:47500, status:'Paid', date:'08 Dec 2026'}
  ], items: [
    {name:'10 Laptops', category:'Electronics', stock:12, status:'In stock'}, {name:'Rice 50kg', category:'Groceries', stock:4, status:'Low stock'}, {name:'Office Printer', category:'Equipment', stock:0, status:'Out of stock'}
  ]};
  const money = (n) => `₦${Number(n).toLocaleString('en-NG')}`;
  const esc = (s) => String(s).replace(/[&<>'"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
  const $ = (s) => root.querySelector(s);
  const view = (name) => { state.view = name; render(); };
  const statusClass = (s) => s.toLowerCase().replace(' ','-');
  function render(){
    root.querySelectorAll('[data-rb-view]').forEach(el => { el.hidden = el.dataset.rbView !== state.view; });
    root.querySelectorAll('[data-rb-nav]').forEach(el => el.classList.toggle('is-active', el.dataset.rbNav === state.view));
    if(state.view === 'overview') renderOverview();
    if(state.view === 'orders') renderOrders();
    if(state.view === 'inventory') renderInventory();
  }
  function renderOverview(){ const rows = state.orders.slice(0,4); $('#rb-recent').innerHTML = rows.map(orderRow).join(''); $('#rb-recent').querySelectorAll('tr').forEach(r=>r.onclick=()=>openDrawer(state.orders.find(o=>o.id===r.dataset.id))); }
  function orderRow(o){return `<tr data-id="${esc(o.id)}"><td><strong>${esc(o.id)}</strong><br><span class="rb-table-muted">${esc(o.date)}</span></td><td>${esc(o.customer)}</td><td>${esc(o.type)}</td><td>${money(o.amount)}</td><td><span class="rb-sandbox__status ${statusClass(o.status)}">${esc(o.status)}</span></td></tr>`}
  function renderOrders(){ const q=state.orderSearch.toLowerCase(); const list=state.orders.filter(o=>(state.orderFilter==='All'||o.status===state.orderFilter)&&(!q||`${o.id} ${o.customer} ${o.type}`.toLowerCase().includes(q))); $('#rb-orders').innerHTML=list.length?list.map(orderRow).join(''):`<tr><td colspan="5" class="rb-sandbox__empty">No matching records.</td></tr>`; $('#rb-orders').querySelectorAll('tr[data-id]').forEach(r=>r.onclick=()=>openDrawer(state.orders.find(o=>o.id===r.dataset.id))); }
  function renderInventory(){ const q=state.itemSearch.toLowerCase(); const list=state.items.filter(i=>!q||`${i.name} ${i.category}`.toLowerCase().includes(q)); $('#rb-items').innerHTML=list.length?list.map(i=>`<tr><td><strong>${esc(i.name)}</strong></td><td>${esc(i.category)}</td><td>${i.stock}</td><td><span class="rb-sandbox__status ${statusClass(i.status)}">${esc(i.status)}</span></td></tr>`).join(''):`<tr><td colspan="4" class="rb-sandbox__empty">No matching items.</td></tr>`; $('#rb-item-count').textContent=`${state.items.length} items`; }
  function openDrawer(o){ $('#rb-drawer-content').innerHTML=`<button class="rb-sandbox__button" data-rb-close>Close</button><p class="rb-sandbox__eyebrow">TRANSACTION DETAIL</p><h3>${esc(o.id)}</h3><p><strong>${esc(o.customer)}</strong><br>${esc(o.type)} on ${esc(o.date)}</p><div class="rb-sandbox__kpi"><small>Amount</small><strong>${money(o.amount)}</strong><span class="rb-sandbox__status ${statusClass(o.status)}">${esc(o.status)}</span></div>`; $('#rb-drawer').classList.add('is-open'); $('#rb-drawer').querySelector('[data-rb-close]').onclick=()=>$('#rb-drawer').classList.remove('is-open'); }
  root.addEventListener('click', e=>{ const nav=e.target.closest('[data-rb-nav]'); if(nav)view(nav.dataset.rbNav); const filter=e.target.closest('[data-rb-filter]'); if(filter){state.orderFilter=filter.dataset.rbFilter;root.querySelectorAll('[data-rb-filter]').forEach(x=>x.classList.toggle('is-active',x===filter));renderOrders();} if(e.target.matches('[data-rb-add]'))$('#rb-modal').classList.add('is-open'); if(e.target.matches('[data-rb-cancel]'))$('#rb-modal').classList.remove('is-open'); });
  root.querySelector('[data-rb-order-search]').oninput=e=>{state.orderSearch=e.target.value;renderOrders()}; root.querySelector('[data-rb-item-search]').oninput=e=>{state.itemSearch=e.target.value;renderInventory()};
  $('#rb-add-form').onsubmit=e=>{e.preventDefault();const fd=new FormData(e.target);const name=fd.get('name').trim();const stock=Number(fd.get('stock'));if(!name||!Number.isFinite(stock)||stock<0)return;state.items.unshift({name,category:fd.get('category')||'General',stock,status:stock?'In stock':'Out of stock'});e.target.reset();$('#rb-modal').classList.remove('is-open');renderInventory()};
  render();
})();
