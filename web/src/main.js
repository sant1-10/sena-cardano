import { BrowserWallet, KoiosProvider, deserializeAddress } from "@meshsdk/core";
import { SenaContract, parseSenaDatum } from "practica-off-chain";

const NETWORK = "preview";
const EXPLORER = "https://preview.cardanoscan.io/transaction/";
const $ = (id) => document.getElementById(id);

let wallet = null;
let contrato = null;
let senaActual = null;
let miKeyHash = null;

// ---------- utilidades de pantalla ----------
function log(msg, tipo = "info") {
  const p = document.createElement("p");
  p.className = tipo;
  p.innerHTML = `<span>${new Date().toLocaleTimeString()}</span> ${msg}`;
  $("log").prepend(p);
}
function linkTx(hash) {
  return `<a href="${EXPLORER}${hash}" target="_blank" rel="noopener">${hash.slice(0, 12)}…</a>`;
}
function errorTexto(e) {
  console.error(e);
  const m = [e?.code !== undefined ? `[${e.code}]` : "", e?.info || e?.message || (typeof e === "object" ? JSON.stringify(e) : String(e))].join(" ").trim();
  if (/resolve|unknown input|not found in utxo|InputsNotFound/i.test(m)) return m + " — Tu billetera todavía no sincronizó esos fondos: esperá a que Lace muestre el saldo y probá de nuevo.";
  if (/collateral/i.test(m)) return m + " — Activá el colateral en tu billetera (Lace: Configuración > Colateral).";
  if (/declined|cancel|refused/i.test(m)) return "Firma cancelada en la billetera.";
  return m;
}
function ocupado(btn, si) {
  btn.disabled = si;
  btn.dataset.txt ??= btn.textContent;
  btn.textContent = si ? "Procesando…" : btn.dataset.txt;
}
function actualizarBotones() {
  const listo = Boolean(contrato);
  $("btnDejar").disabled = !listo;
  $("btnBuscar").disabled = !listo;
}

// ---------- configuración ----------
// Koios es un proveedor público y gratuito: no hace falta cuenta ni clave.
// (Blockfrost cerró las cuentas nuevas y apaga Preview el 15/12/2026.)
// Pasa por el proxy de vite.config.js (Koios bloquea CORS desde el navegador).
const KOIOS_URL = `${location.origin}/koios/api/v1`;
const manana = new Date(Date.now() + 24 * 3600 * 1000);
manana.setSeconds(0, 0);
$("limite").value = new Date(manana.getTime() - manana.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

function armarContrato() {
  contrato = null;
  if (!wallet) { actualizarBotones(); return; }
  try {
    const provider = new KoiosProvider(KOIOS_URL);
    // Con una URL y sin clave, Mesh igual manda "Authorization: Bearer undefined";
    // Koios lo rechaza y Mesh devuelve "sin fondos" en silencio. Lo sacamos.
    delete provider._axiosInstance.defaults.headers.Authorization;
    // El KoiosProvider de Mesh 1.9 no implementa fetchCostModels: lo completamos
    // con los parámetros de protocolo que publica Koios (orden V1, V2, V3).
    provider.fetchCostModels = async () => {
      const r = await fetch(`${KOIOS_URL}/cli_protocol_params`);
      if (!r.ok) throw new Error(`Koios respondió ${r.status} al pedir los cost models.`);
      const { costModels } = await r.json();
      return [costModels.PlutusV1, costModels.PlutusV2, costModels.PlutusV3];
    };
    // Algunas billeteras (Lace recién configurada) tardan en informar el colateral
    // aunque ya exista. Si no lo informan, usamos un UTxO propio solo con ADA de
    // 5 ADA o más, que es lo que exige Cardano para el colateral.
    const walletConColateral = {
      getUtxos: () => wallet.getUtxos(),
      getChangeAddress: () => wallet.getChangeAddress(),
      signTx: (tx) => wallet.signTx(tx, true), // firma parcial: el script no tiene clave
      submitTx: (tx) => wallet.submitTx(tx),
      getCollateral: async () => {
        const propio = await wallet.getCollateral().catch(() => []);
        if (propio.length > 0) return propio;
        const utxos = await wallet.getUtxos();
        const soloAda = utxos
          .filter((u) => u.output.amount.length === 1 && u.output.amount[0].unit === "lovelace")
          .filter((u) => BigInt(u.output.amount[0].quantity) >= 5_000_000n)
          .sort((a, b) => (BigInt(a.output.amount[0].quantity) < BigInt(b.output.amount[0].quantity) ? -1 : 1));
        return soloAda.slice(0, 1);
      },
    };
    contrato = new SenaContract({ fetcher: provider, submitter: provider, evaluator: provider, wallet: walletConColateral, network: NETWORK });
    log(`Contrato listo. Dirección del contrato: <code>${contrato.scriptAddress.slice(0, 24)}…</code>`, "ok");
  } catch (e) {
    log(errorTexto(e), "error");
  }
  actualizarBotones();
}

// ---------- billetera ----------
function mostrarBilleteras() {
  const instaladas = BrowserWallet.getInstalledWallets();
  const cont = $("walletButtons");
  cont.innerHTML = "";
  if (instaladas.length === 0) {
    cont.innerHTML = '<p class="hint">No se encontró ninguna billetera. Instalá Lace o Eternl en el navegador y recargá la página.</p>';
    return;
  }
  for (const w of instaladas) {
    const b = document.createElement("button");
    b.className = "secondary wallet";
    b.innerHTML = `<img src="${w.icon}" alt="" /> ${w.name}`;
    b.onclick = () => conectar(w.id, b);
    cont.appendChild(b);
  }
}

async function conectar(id, btn) {
  ocupado(btn, true);
  try {
    wallet = await BrowserWallet.enable(id);
    const red = await wallet.getNetworkId();
    if (red !== 0) throw new Error("La billetera está en mainnet. Cambiala a la red Preview.");
    const addr = await wallet.getChangeAddress();
    miKeyHash = deserializeAddress(addr).pubKeyHash;
    const lovelace = await wallet.getLovelace();
    $("addr").textContent = addr;
    $("balance").textContent = (Number(lovelace) / 1e6).toFixed(2);
    $("walletInfo").classList.remove("hidden");
    log(`Billetera ${id} conectada.`, "ok");
    armarContrato();
  } catch (e) {
    wallet = null;
    log(errorTexto(e), "error");
  } finally {
    ocupado(btn, false);
  }
}

// ---------- dejar seña ----------
$("btnDejar").onclick = async () => {
  const btn = $("btnDejar");
  ocupado(btn, true);
  try {
    const ada = Number($("monto").value);
    if (!(ada >= 2)) throw new Error("La seña mínima es de 2 ADA.");
    const limite = new Date($("limite").value).getTime();
    const tx = await contrato.bloquearSena({
      direccionComercio: $("comercio").value.trim(),
      lovelace: BigInt(Math.round(ada * 1e6)),
      limite,
    });
    log("Transacción armada. Firmala en tu billetera…");
    const hash = await contrato.signAndSubmit(tx);
    $("txHash").value = hash;
    log(`Seña enviada: ${linkTx(hash)}. Pasale este código al comercio. Tarda ~1 minuto en confirmarse.`, "ok");
  } catch (e) {
    log(errorTexto(e), "error");
  } finally {
    ocupado(btn, false);
  }
};

// ---------- buscar / cobrar / recuperar ----------
$("btnBuscar").onclick = async () => {
  const btn = $("btnBuscar");
  ocupado(btn, true);
  $("btnCobrar").classList.add("hidden");
  $("btnRecuperar").classList.add("hidden");
  $("senaInfo").classList.add("hidden");
  try {
    const hash = $("txHash").value.trim();
    if (!/^[0-9a-f]{64}$/i.test(hash)) throw new Error("El código debe tener 64 caracteres hexadecimales.");
    senaActual = await contrato.getSenaUtxo(hash.toLowerCase());
    if (!senaActual) throw new Error("No encontré esa seña: puede que todavía no se confirmó o que ya se cobró/recuperó.");
    const d = parseSenaDatum(senaActual);
    const ada = Number(senaActual.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0) / 1e6;
    const vencida = Date.now() > d.limite;
    const soyComercio = miKeyHash === d.comercio;
    const soyCliente = miKeyHash === d.cliente;
    $("senaInfo").innerHTML = `
      <div><b>Monto:</b> ${ada} ADA</div>
      <div><b>Fecha límite:</b> ${new Date(d.limite).toLocaleString()} ${vencida ? '<span class="tag warn">vencida</span>' : '<span class="tag ok">vigente</span>'}</div>
      <div><b>Tu rol:</b> ${soyComercio ? "comercio" : soyCliente ? "cliente" : "ninguno (esta billetera no participa)"}</div>`;
    $("senaInfo").classList.remove("hidden");
    if (soyComercio && !vencida) $("btnCobrar").classList.remove("hidden");
    if (soyCliente && vencida) $("btnRecuperar").classList.remove("hidden");
    if (soyCliente && !vencida) log("Sos el cliente: vas a poder recuperarla cuando pase la fecha límite.", "warn");
    if (soyComercio && vencida) log("La fecha límite pasó: el comercio ya no puede cobrar.", "warn");
  } catch (e) {
    log(errorTexto(e), "error");
  } finally {
    ocupado(btn, false);
  }
};

async function gastar(btn, fn, texto) {
  ocupado(btn, true);
  try {
    const tx = await fn(senaActual);
    log("Transacción armada. Firmala en tu billetera…");
    const hash = await contrato.signAndSubmit(tx);
    log(`${texto}: ${linkTx(hash)}`, "ok");
    btn.classList.add("hidden");
  } catch (e) {
    log(errorTexto(e), "error");
  } finally {
    ocupado(btn, false);
  }
}
$("btnCobrar").onclick = () => gastar($("btnCobrar"), contrato.cobrarSena, "Seña cobrada");
$("btnRecuperar").onclick = () => gastar($("btnRecuperar"), contrato.recuperarSena, "Seña recuperada");

// Las extensiones se inyectan un poco después de cargar la página.
setTimeout(mostrarBilleteras, 500);
log("Bienvenido. Seguí los pasos 1 a 3.");
