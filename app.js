// ================================
// Catatan Keuangan Agen (LocalStorage) + Hutang + Profit Setelah Lunas
// ================================
const LS_KEY = "agen_keuangan_v2";

const $ = (q) => document.querySelector(q);
const $$ = (q) => document.querySelectorAll(q);

const nowDateISO = () => new Date().toISOString().slice(0, 10);
const nowISO = () => new Date().toISOString();

function uid(prefix="id"){
  return `${prefix}_${Math.random().toString(16).slice(2)}_${Date.now()}`;
}

function rupiah(n){
  const x = Math.round(Number(n || 0));
  return "Rp " + x.toLocaleString("id-ID");
}

function clamp0(n){ return Math.max(0, Number(n || 0)); }

function getDefaultState(){
  return {
    init: { cash: 0, atm: 0 },
    owners: [],
    transactions: [],
    meta: { createdAt: nowISO(), updatedAt: nowISO() }
  };
}

function loadState(){
  const raw = localStorage.getItem(LS_KEY);
  if(!raw) return getDefaultState();
  try{
    const parsed = JSON.parse(raw);
    if(!parsed || typeof parsed !== "object") return getDefaultState();
    parsed.init = parsed.init || { cash: 0, atm: 0 };
    parsed.owners = Array.isArray(parsed.owners) ? parsed.owners : [];
    parsed.transactions = Array.isArray(parsed.transactions) ? parsed.transactions : [];
    parsed.meta = parsed.meta || { createdAt: nowISO(), updatedAt: nowISO() };
    return parsed;
  }catch{
    return getDefaultState();
  }
}

function saveState(state){
  state.meta = state.meta || {};
  state.meta.updatedAt = nowISO();
  localStorage.setItem(LS_KEY, JSON.stringify(state));
}

// ================================
// Profit rules (sesuai kamu):
// - 1.000 – 999.999 => 5.000
// - 1.000.000 – 1.999.999 => 10.000
// - dst, naik 5.000 per 1 juta
// Rumus: (floor(amount/1_000_000) + 1) * 5_000
// Profit hanya untuk transaksi jasa: tarik_tunai & transfer
// Profit TIDAK masuk sebelum transaksi lunas (paid=true)
// ================================
function calcProfit(amount){
  const a = Math.floor(Number(amount || 0));
  if(a < 1000) return 0;
  return (Math.floor(a / 1_000_000) + 1) * 5_000;
}

function profitForType(type, amount){
  if(type === "tarik_tunai" || type === "transfer") return calcProfit(amount);
  return 0;
}

// ================================
// Derive balances/profit/debt from init + transactions
// IMPORTANT:
// - Jika transaksi "dihutang" (isDebt=true) dan belum dibayar (paid=false):
//   -> TIDAK mengubah saldo cash/atm
//   -> Profit juga TIDAK masuk
// - Setelah dibayar (paid=true):
//   -> baru saldo berubah sesuai jenis transaksi
//   -> profit masuk
// ================================
function computeDerived(state){
  let cash = clamp0(state.init?.cash);
  let atm  = clamp0(state.init?.atm);
  let profitTotal = 0;
  let debtTotal = 0;

  const txs = [...state.transactions].sort((a,b)=>{
    const da = (a.date || "").localeCompare(b.date || "");
    if(da !== 0) return da;
    return (a.createdAt || "").localeCompare(b.createdAt || "");
  });

  for(const tx of txs){
    const amount = clamp0(tx.amount);
    const type = tx.type;

    const isDebt = !!tx.isDebt;
    const paid = (tx.paid === true);

    if(isDebt && !paid){
      debtTotal += amount;
      continue;
    }

    if(type === "tarik_tunai"){
      cash -= amount;
      atm  += amount;
    }else if(type === "transfer"){
      atm  -= amount;
      cash += amount;
    }else if(type === "pengeluaran"){
      const src = tx.source || "cash";
      if(src === "atm") atm -= amount;
      else cash -= amount;
    }

    profitTotal += profitForType(type, amount);
  }

  cash = Math.round(cash);
  atm = Math.round(atm);
  profitTotal = Math.round(profitTotal);
  debtTotal = Math.round(debtTotal);

  return {
    cash, atm,
    total: cash + atm,
    profit: profitTotal,
    debt: debtTotal
  };
}

function canApplySettledTx(derived, tx){
  const amount = clamp0(tx.amount);
  const type = tx.type;

  let cash = derived.cash;
  let atm  = derived.atm;

  if(type === "tarik_tunai"){
    cash -= amount; atm += amount;
  }else if(type === "transfer"){
    atm -= amount; cash += amount;
  }else if(type === "pengeluaran"){
    if((tx.source || "cash") === "atm") atm -= amount;
    else cash -= amount;
  }
  return cash >= 0 && atm >= 0;
}

// ================================
// UI elements
// ================================
const el = {
  vTotal: $("#vTotal"),
  vCash: $("#vCash"),
  vATM: $("#vATM"),
  vProfit: $("#vProfit"),
  vDebt: $("#vDebt"),
  lastUpdate: $("#lastUpdate"),

  txForm: $("#txForm"),
  txDate: $("#txDate"),
  txType: $("#txType"),
  txAmount: $("#txAmount"),
  txSource: $("#txSource"),
  sourceWrap: $("#sourceWrap"),
  txNote: $("#txNote"),
  txDebt: $("#txDebt"),
  debtWrap: $("#debtWrap"),
  profitHint: $("#profitHint"),
  txNotice: $("#txNotice"),
  btnCancelEdit: $("#btnCancelEdit"),
  btnSaveTx: $("#btnSaveTx"),

  initForm: $("#initForm"),
  initCash: $("#initCash"),
  initATM: $("#initATM"),

  txBody: $("#txBody"),
  txCount: $("#txCount"),
  fType: $("#fType"),
  fQuery: $("#fQuery"),

  ownerForm: $("#ownerForm"),
  ownerId: $("#ownerId"),
  ownerName: $("#ownerName"),
  ownerAmount: $("#ownerAmount"),
  ownerNote: $("#ownerNote"),
  ownerBody: $("#ownerBody"),
  ownerCount: $("#ownerCount"),
  btnCancelOwnerEdit: $("#btnCancelOwnerEdit"),

  btnExport: $("#btnExport"),
  fileImport: $("#fileImport"),
  btnReset: $("#btnReset"),
};

let state = loadState();
let editingTxId = null;
let editingOwnerId = null;

// ================================
// Rendering
// ================================
function render(){
  const derived = computeDerived(state);

  el.vTotal.textContent  = rupiah(derived.total);
  el.vCash.textContent   = rupiah(derived.cash);
  el.vATM.textContent    = rupiah(derived.atm);
  el.vProfit.textContent = rupiah(derived.profit);
  el.vDebt.textContent   = rupiah(derived.debt);

  el.lastUpdate.textContent = new Date(state.meta?.updatedAt || Date.now()).toLocaleString("id-ID");

  el.initCash.value = clamp0(state.init?.cash);
  el.initATM.value  = clamp0(state.init?.atm);

  updateTxFormVisibility();
  updateProfitHint();
  renderTxTable();
  renderOwnerTable();
}

function badgeForType(type){
  if(type === "tarik_tunai") return `<span class="badge blue">Tarik Tunai</span>`;
  if(type === "transfer") return `<span class="badge green">Transfer</span>`;
  if(type === "pengeluaran") return `<span class="badge red">Pengeluaran</span>`;
  return `<span class="badge">${type}</span>`;
}

function statusBadge(tx){
  if(tx.isDebt){
    if(tx.paid) return `<span class="badge green">Lunas</span>`;
    return `<span class="badge amber">Hutang</span>`;
  }
  return `<span class="badge">Normal</span>`;
}

function txImpactText(tx){
  const a = clamp0(tx.amount);

  if(tx.isDebt && !tx.paid){
    return `Belum dihitung (tunggu dibayar)`;
  }

  if(tx.type === "tarik_tunai") return `Cash -${rupiah(a)} • ATM +${rupiah(a)}`;
  if(tx.type === "transfer") return `ATM -${rupiah(a)} • Cash +${rupiah(a)}`;
  if(tx.type === "pengeluaran"){
    const src = tx.source === "atm" ? "ATM" : "Cash";
    return `${src} -${rupiah(a)} (Total berkurang)`;
  }
  return "-";
}

function renderTxTable(){
  const typeFilter = el.fType.value || "all";
  const q = (el.fQuery.value || "").trim().toLowerCase();

  const txs = [...state.transactions].sort((a,b)=>{
    const da = (b.date || "").localeCompare(a.date || "");
    if(da !== 0) return da;
    return (b.createdAt || "").localeCompare(a.createdAt || "");
  });

  const filtered = txs.filter(tx=>{
    if(typeFilter !== "all" && tx.type !== typeFilter) return false;
    if(q){
      const note = (tx.note || "").toLowerCase();
      if(!note.includes(q)) return false;
    }
    return true;
  });

  el.txBody.innerHTML = filtered.map(tx=>{
    const amount = clamp0(tx.amount);
    const profit = (tx.isDebt && !tx.paid) ? 0 : profitForType(tx.type, amount);

    const canPay = tx.isDebt && !tx.paid;
    const payBtn = canPay
      ? `<button class="link-btn pay" data-act="pay" data-id="${tx.id}">Bayar</button>`
      : "";

    return `
      <tr>
        <td>${tx.date || "-"}</td>
        <td>${badgeForType(tx.type)}</td>
        <td>${statusBadge(tx)}</td>
        <td><b>${rupiah(amount)}</b></td>
        <td>${rupiah(profit)}</td>
        <td class="muted">${txImpactText(tx)}</td>
        <td>${(tx.note || "").replace(/</g,"&lt;")}</td>
        <td>
          <div class="action-links">
            ${payBtn}
            <button class="link-btn" data-act="edit" data-id="${tx.id}">Edit</button>
            <button class="link-btn danger" data-act="del" data-id="${tx.id}">Hapus</button>
          </div>
        </td>
      </tr>
    `;
  }).join("");

  el.txCount.textContent = `${filtered.length} transaksi (total tersimpan: ${state.transactions.length})`;
}

function renderOwnerTable(){
  const owners = [...state.owners].sort((a,b)=> (a.name||"").localeCompare(b.name||""));

  el.ownerBody.innerHTML = owners.map(o=>{
    return `
      <tr>
        <td><b>${(o.name||"").replace(/</g,"&lt;")}</b></td>
        <td>${rupiah(o.amount)}</td>
        <td>${(o.note||"").replace(/</g,"&lt;")}</td>
        <td>
          <div class="action-links">
            <button class="link-btn" data-oact="edit" data-id="${o.id}">Edit</button>
            <button class="link-btn danger" data-oact="del" data-id="${o.id}">Hapus</button>
          </div>
        </td>
      </tr>
    `;
  }).join("");

  el.ownerCount.textContent = `${owners.length} pemilik`;
}

// Tabs
function setupTabs(){
  $$(".tab").forEach(btn=>{
    btn.addEventListener("click", ()=>{
      $$(".tab").forEach(t=>t.classList.remove("active"));
      btn.classList.add("active");

      const tab = btn.dataset.tab;
      $("#tab-history").hidden = tab !== "history";
      $("#tab-owners").hidden = tab !== "owners";
    });
  });
}

// Tx helpers
function updateTxFormVisibility(){
  const type = el.txType.value;

  el.sourceWrap.style.display = (type === "pengeluaran") ? "block" : "none";

  const showDebt = (type === "tarik_tunai" || type === "transfer");
  el.debtWrap.style.display = showDebt ? "block" : "none";
  if(!showDebt) el.txDebt.checked = false;
}

function updateProfitHint(){
  const type = el.txType.value;
  const amount = clamp0(el.txAmount.value);
  const isDebt = !!el.txDebt.checked;
  const p = profitForType(type, amount);

  if(type === "pengeluaran"){
    el.profitHint.textContent = `Keuntungan transaksi: ${rupiah(0)} (pengeluaran tidak ada profit)`;
    return;
  }

  if(isDebt){
    el.profitHint.textContent = `Keuntungan transaksi: ${rupiah(p)} (ditahan, masuk setelah dibayar)`;
  }else{
    el.profitHint.textContent = `Keuntungan transaksi: ${rupiah(p)} (langsung masuk)`;
  }
}

function showTxError(msg){
  el.txNotice.hidden = false;
  el.txNotice.textContent = msg;
}

function clearTxError(){
  el.txNotice.hidden = true;
  el.txNotice.textContent = "";
}

function resetTxForm(){
  editingTxId = null;
  el.btnCancelEdit.hidden = true;
  el.btnSaveTx.textContent = "Simpan Transaksi";
  el.txForm.reset();
  el.txDate.value = nowDateISO();
  el.txType.value = "tarik_tunai";
  el.txSource.value = "cash";
  el.txDebt.checked = false;
  updateTxFormVisibility();
  updateProfitHint();
  clearTxError();
}

function resetOwnerForm(){
  editingOwnerId = null;
  el.btnCancelOwnerEdit.hidden = true;
  $("#btnSaveOwner").textContent = "Simpan";
  el.ownerId.value = "";
  el.ownerForm.reset();
}

// Events
el.txType.addEventListener("change", ()=>{
  updateTxFormVisibility();
  updateProfitHint();
});
el.txAmount.addEventListener("input", updateProfitHint);
el.txDebt.addEventListener("change", updateProfitHint);

// Save transaction
el.txForm.addEventListener("submit", (e)=>{
  e.preventDefault();
  clearTxError();

  const type = el.txType.value;
  const isDebtAllowed = (type === "tarik_tunai" || type === "transfer");
  const isDebt = isDebtAllowed ? !!el.txDebt.checked : false;

  const tx = {
    id: editingTxId || uid("tx"),
    date: el.txDate.value || nowDateISO(),
    type,
    amount: clamp0(el.txAmount.value),
    source: type === "pengeluaran" ? (el.txSource.value || "cash") : null,
    note: (el.txNote.value || "").trim(),
    isDebt,
    paid: isDebt ? false : true,
    paidAt: isDebt ? null : nowISO(),
    createdAt: nowISO()
  };

  if(tx.amount < 1000){
    showTxError("Nominal minimal Rp 1.000.");
    return;
  }

  // Validate balance only if settled now
  let tempState = state;
  if(editingTxId){
    tempState = { ...state, transactions: state.transactions.filter(t=>t.id !== editingTxId) };
  }
  const derivedTemp = computeDerived(tempState);

  if(!tx.isDebt && !canApplySettledTx(derivedTemp, tx)){
    showTxError("Saldo tidak cukup untuk transaksi ini (akan membuat Cash/ATM minus).");
    return;
  }

  if(editingTxId){
    state.transactions = state.transactions.filter(t=>t.id !== editingTxId);
  }
  state.transactions.push(tx);
  saveState(state);

  resetTxForm();
  render();
});

// Cancel edit tx
el.btnCancelEdit.addEventListener("click", resetTxForm);

// Init balances
el.initForm.addEventListener("submit", (e)=>{
  e.preventDefault();
  state.init.cash = clamp0(el.initCash.value);
  state.init.atm  = clamp0(el.initATM.value);
  saveState(state);
  render();
});

// History actions
el.txBody.addEventListener("click", (e)=>{
  const btn = e.target.closest("button");
  if(!btn) return;

  const act = btn.dataset.act;
  const id = btn.dataset.id;

  const tx = state.transactions.find(t=>t.id === id);
  if(!tx) return;

  if(act === "pay"){
    if(!(tx.isDebt && !tx.paid)){
      alert("Transaksi ini bukan hutang / sudah lunas.");
      return;
    }
    const ok = confirm(`Tandai hutang ini sebagai LUNAS?\nNominal: ${rupiah(tx.amount)}\nProfit akan masuk setelah lunas.`);
    if(!ok) return;

    const derivedBefore = computeDerived({ ...state, transactions: state.transactions.filter(t=>t.id !== id) });
    const txAsSettled = { ...tx, paid: true };

    if(!canApplySettledTx(derivedBefore, txAsSettled)){
      alert("Gagal melunasi: jika dilunasi sekarang saldo akan menjadi minus. Cek saldo awal/transaksi lain.");
      return;
    }

    tx.paid = true;
    tx.paidAt = nowISO();
    saveState(state);
    render();
    return;
  }

  if(act === "edit"){
    editingTxId = id;
    el.btnCancelEdit.hidden = false;
    el.btnSaveTx.textContent = "Simpan Perubahan";

    el.txDate.value = tx.date || nowDateISO();
    el.txType.value = tx.type || "tarik_tunai";
    el.txAmount.value = clamp0(tx.amount);
    el.txSource.value = tx.source || "cash";
    el.txNote.value = tx.note || "";

    const isDebtAllowed = (tx.type === "tarik_tunai" || tx.type === "transfer");
    el.txDebt.checked = isDebtAllowed ? (!!tx.isDebt && !tx.paid) : false;

    updateTxFormVisibility();
    updateProfitHint();
    clearTxError();
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }

  if(act === "del"){
    const ok = confirm("Hapus transaksi ini?");
    if(!ok) return;
    state.transactions = state.transactions.filter(t=>t.id !== id);
    saveState(state);
    if(editingTxId === id) resetTxForm();
    render();
    return;
  }
});

// Filters
el.fType.addEventListener("change", renderTxTable);
el.fQuery.addEventListener("input", renderTxTable);

// Owners
el.ownerForm.addEventListener("submit", (e)=>{
  e.preventDefault();

  const owner = {
    id: editingOwnerId || uid("own"),
    name: (el.ownerName.value || "").trim(),
    amount: clamp0(el.ownerAmount.value),
    note: (el.ownerNote.value || "").trim(),
    createdAt: nowISO()
  };

  if(!owner.name){
    alert("Nama pemilik wajib diisi.");
    return;
  }

  if(editingOwnerId){
    state.owners = state.owners.filter(o=>o.id !== editingOwnerId);
  }
  state.owners.push(owner);
  saveState(state);

  resetOwnerForm();
  renderOwnerTable();
});

el.btnCancelOwnerEdit.addEventListener("click", resetOwnerForm);

el.ownerBody.addEventListener("click", (e)=>{
  const btn = e.target.closest("button");
  if(!btn) return;
  const act = btn.dataset.oact;
  const id = btn.dataset.id;
  const o = state.owners.find(x=>x.id === id);
  if(!o) return;

  if(act === "edit"){
    editingOwnerId = id;
    el.btnCancelOwnerEdit.hidden = false;
    $("#btnSaveOwner").textContent = "Simpan Perubahan";
    el.ownerId.value = id;
    el.ownerName.value = o.name || "";
    el.ownerAmount.value = clamp0(o.amount);
    el.ownerNote.value = o.note || "";
    return;
  }

  if(act === "del"){
    const ok = confirm("Hapus pemilik/modal ini?");
    if(!ok) return;
    state.owners = state.owners.filter(x=>x.id !== id);
    saveState(state);
    if(editingOwnerId === id) resetOwnerForm();
    renderOwnerTable();
    return;
  }
});

// Export/Import/Reset
el.btnExport.addEventListener("click", ()=>{
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `agen-mandiri-backup-${new Date().toISOString().slice(0,10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
});

el.fileImport.addEventListener("change", async ()=>{
  const file = el.fileImport.files?.[0];
  if(!file) return;
  try{
    const text = await file.text();
    const data = JSON.parse(text);
    if(!data || typeof data !== "object") throw new Error("Format tidak valid.");
    if(!("transactions" in data) || !Array.isArray(data.transactions)) throw new Error("File tidak berisi transaksi.");
    state = {
      ...getDefaultState(),
      ...data,
      init: data.init || { cash: 0, atm: 0 },
      owners: Array.isArray(data.owners) ? data.owners : [],
      transactions: Array.isArray(data.transactions) ? data.transactions : [],
      meta: data.meta || { createdAt: nowISO(), updatedAt: nowISO() }
    };
    saveState(state);
    resetTxForm();
    resetOwnerForm();
    render();
    alert("Import berhasil.");
  }catch(err){
    alert("Import gagal: " + (err?.message || "File rusak"));
  }finally{
    el.fileImport.value = "";
  }
});

el.btnReset.addEventListener("click", ()=>{
  const ok = confirm("Reset semua data? Ini akan menghapus saldo awal, transaksi, dan pemilik modal.");
  if(!ok) return;
  localStorage.removeItem(LS_KEY);
  state = getDefaultState();
  resetTxForm();
  resetOwnerForm();
  render();
});

// Init
function init(){
  setupTabs();
  el.txDate.value = nowDateISO();
  updateTxFormVisibility();
  updateProfitHint();
  render();
}
init();