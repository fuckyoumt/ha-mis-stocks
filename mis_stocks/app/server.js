"use strict";
// Motor FIFO compilado (mismo código que OfficeScript_FIFO.ts)
"use strict";
const EPS = 1e-7;
function anioDe(serial) {
    const d = new Date(Math.round((serial - 25569) * 86400000));
    return d.getUTCFullYear();
}
function sumaMeses(serial, meses) {
    const d = new Date(Math.round((serial - 25569) * 86400000));
    d.setUTCMonth(d.getUTCMonth() + meses);
    return Math.round(d.getTime() / 86400000) + 25569;
}
function r2(x) { return Math.round(x * 100) / 100; }
function calcularFIFO(ops) {
    const orden = ops.slice().sort((a, b) => {
        if (a.fecha !== b.fecha)
            return a.fecha - b.fecha;
        const ta = a.tipo === "C" ? 0 : 1, tb = b.tipo === "C" ? 0 : 1;
        if (ta !== tb)
            return ta - tb;
        return a.fila - b.fila;
    });
    const colas = new Map();
    const todos = new Map();
    const ventas = [];
    let nid = 0;
    for (const op of orden) {
        if (!colas.has(op.isin)) {
            colas.set(op.isin, []);
            todos.set(op.isin, []);
        }
        const cola = colas.get(op.isin);
        if (op.tipo === "C") {
            const coste = op.cantidad * op.precio + op.comision + op.otros;
            const l = { id: nid++, op: op, qty: op.cantidad, resto: op.cantidad, coste: coste, finFecha: -1 };
            cola.push(l);
            todos.get(op.isin).push(l);
        }
        else if (op.tipo === "V") {
            let falta = op.cantidad;
            const cons = [];
            while (falta > EPS && cola.length > 0) {
                const l = cola[0];
                const q = Math.min(falta, l.resto);
                cons.push({ lote: l, qty: q, coste: l.coste * q / l.qty });
                l.resto -= q;
                falta -= q;
                if (l.resto <= EPS) {
                    l.resto = 0;
                    l.finFecha = op.fecha;
                    cola.shift();
                }
            }
            const trans = op.cantidad * op.precio - op.comision - op.otros;
            let adq = 0;
            for (const c of cons)
                adq += c.coste;
            ventas.push({ op: op, anio: anioDe(op.fecha), qty: op.cantidad, transmision: trans, adquisicion: adq,
                resultado: trans - adq, consumos: cons, faltan: falta > EPS ? falta : 0,
                aplazada: 0, anioLibera: 0, aviso: falta > 1e-4 ? "Faltan " + falta.toFixed(6) + " títulos en compras" : "" });
        }
    }
    // Regla de los 2 meses (aproximación: se aplaza la parte proporcional a los títulos homogéneos
    // comprados en los 2 meses anteriores o posteriores que sigan en cartera tras la venta)
    for (const v of ventas) {
        if (v.resultado >= 0)
            continue;
        const desde = sumaMeses(v.op.fecha, -2), hasta = sumaMeses(v.op.fecha, 2);
        const usados = new Set();
        for (const c of v.consumos)
            if (c.lote.resto <= EPS && c.lote.finFecha === v.op.fecha)
                usados.add(c.lote.id);
        let qRep = 0;
        let libera = 0;
        let abierta = false;
        for (const l of todos.get(v.op.isin)) {
            if (l.op.fecha < desde || l.op.fecha > hasta)
                continue;
            if (usados.has(l.id))
                continue;
            let disponible;
            if (l.op.fecha <= v.op.fecha) {
                // títulos de ese lote que siguen vivos justo después de esta venta
                let consumidoHasta = 0;
                for (const w of ventas) {
                    if (w.op.isin !== v.op.isin)
                        continue;
                    const posterior = w.op.fecha > v.op.fecha || (w.op.fecha === v.op.fecha && w.op.fila > v.op.fila);
                    if (posterior)
                        continue;
                    for (const c of w.consumos)
                        if (c.lote.id === l.id)
                            consumidoHasta += c.qty;
                }
                disponible = l.qty - consumidoHasta;
            }
            else {
                disponible = l.qty;
            }
            if (disponible <= EPS)
                continue;
            const toma = Math.min(disponible, v.qty - qRep);
            if (toma <= EPS)
                break;
            qRep += toma;
            if (l.finFecha < 0)
                abierta = true;
            else
                libera = Math.max(libera, anioDe(l.finFecha));
        }
        if (qRep > EPS) {
            v.aplazada = v.resultado * Math.min(1, qRep / v.qty);
            v.anioLibera = abierta ? 0 : libera;
            v.aviso = (v.aviso ? v.aviso + ". " : "") + "Regla 2 meses: recompra de " + qRep.toFixed(4) + " títulos; " +
                (abierta ? "pérdida aplazada hasta vender esos títulos" : "se libera en " + libera);
        }
    }
    const abiertos = [];
    colas.forEach((cola) => {
        for (const l of cola)
            if (l.resto > EPS)
                abiertos.push({ lote: l, qty: l.resto, coste: l.coste * l.resto / l.qty });
    });
    return { ventas: ventas, abiertos: abiertos };
}
// Escala del ahorro (estatal + autonómica)
function cuotaAhorro(base) {
    const tramos = [[6000, 0.19], [50000, 0.21], [200000, 0.23], [300000, 0.27], [1e15, 0.30]];
    let cuota = 0, prev = 0;
    for (const t of tramos) {
        if (base <= prev)
            break;
        cuota += (Math.min(base, t[0]) - prev) * t[1];
        prev = t[0];
    }
    return cuota;
}
// Integra y compensa la base del ahorro de un año (art. 49 LIRPF, simplificado)
function resumenAnio(anio, ventas, rendimientos, pend, anioPartida) {
    let gp = 0, apl = 0, lib = 0;
    for (const v of ventas) {
        if (v.anio === anio) {
            gp += v.resultado;
            if (v.aplazada < 0 && v.anioLibera !== anio)
                apl += v.aplazada;
        }
        // las pérdidas aplazadas de ejercicios ya declarados (anteriores al año de partida) no se vuelven a sumar
        if (v.aplazada < 0 && v.anio < anio && v.anio >= anioPartida && v.anioLibera === anio)
            lib += v.aplazada;
    }
    let gpc = gp - apl + lib;
    let rend = rendimientos;
    const p = pend.filter((x) => x.anioOrigen >= anio - 4 && x.importe > 0)
        .map((x) => ({ anioOrigen: x.anioOrigen, importe: x.importe }))
        .sort((a, b) => a.anioOrigen - b.anioOrigen);
    let compPend = 0, compRend = 0;
    if (gpc < 0 && rend > 0) {
        const c = Math.min(-gpc, rend * 0.25);
        rend -= c;
        gpc += c;
        compRend += c;
    }
    if (gpc < 0)
        p.push({ anioOrigen: anio, importe: -gpc });
    else {
        for (const x of p) {
            if (gpc <= 0)
                break;
            const c = Math.min(x.importe, gpc);
            x.importe -= c;
            gpc -= c;
            compPend += c;
        }
        let tope = Math.max(0, rend) * 0.25;
        for (const x of p) {
            if (tope <= 0)
                break;
            if (x.anioOrigen === anio)
                continue;
            const c = Math.min(x.importe, tope);
            x.importe -= c;
            tope -= c;
            rend -= c;
            compPend += c;
        }
    }
    const base = Math.max(0, gpc) + Math.max(0, rend);
    return { anio: anio, gp: gp, aplazadas: apl, liberadas: lib, gpComputable: gp - apl + lib, rendimientos: rendimientos,
        compPend: compPend, compRend: compRend, base: base, cuota: cuotaAhorro(base),
        pendientesFinal: p.filter((x) => x.importe > 0.005) };
}
const F_EUR = "#,##0.00", F_NUM = "#,##0.######", F_FEC = "dd/mm/yyyy", F_TXT = "@", F_GEN = "General";
function nombreValor(ops, isin) {
    for (const o of ops)
        if (o.isin === isin)
            return o.valor;
    return isin;
}
function construirHojas(e) {
    const res = calcularFIFO(e.ops);
    const hojas = [];
    // El saveback se cobra en acciones: es rendimiento (bruto = acciones recibidas + retención)
    const rendTot = e.rend.slice();
    for (const o of e.ops)
        if (o.tipo === "C" && o.origen.toLowerCase() === "saveback")
            rendTot.push({ anio: anioDe(o.fecha), tipo: "Saveback (en especie)", bruto: o.cantidad * o.precio + o.retSb, retencion: o.retSb });
    // --- Ventas
    const fv = [["Fecha", "Año", "ISIN", "Valor", "Títulos", "Valor transmisión", "Valor adquisición", "Resultado",
            "Pérdida aplazada (2 meses)", "Se libera en", "Fila RV", "Aviso"]];
    for (const v of res.ventas) {
        fv.push([v.op.fecha, v.anio, v.op.isin, v.op.valor, v.qty, r2(v.transmision), r2(v.adquisicion), r2(v.resultado),
            v.aplazada < 0 ? r2(v.aplazada) : "", v.aplazada < 0 ? (v.anioLibera > 0 ? v.anioLibera : "Abierta") : "", v.op.fila, v.aviso]);
    }
    hojas.push({ nombre: "Ventas", filas: fv, formatos: [F_FEC, F_GEN, F_TXT, F_TXT, F_NUM, F_EUR, F_EUR, F_EUR, F_EUR, F_GEN, F_GEN, F_TXT],
        anchos: [11, 6, 14, 26, 11, 14, 14, 12, 14, 10, 8, 60], titulos: [0] });
    // --- Detalle FIFO
    const fd = [["Fecha venta", "ISIN", "Valor", "Fila venta", "Fecha compra", "Fila compra", "Títulos imputados", "Coste imputado", "Lote completo"]];
    for (const v of res.ventas)
        for (const c of v.consumos) {
            fd.push([v.op.fecha, v.op.isin, v.op.valor, v.op.fila, c.lote.op.fecha, c.lote.op.fila, c.qty, r2(c.coste),
                Math.abs(c.qty - c.lote.qty) < EPS ? "Sí" : "Parcial (" + c.lote.qty + ")"]);
        }
    hojas.push({ nombre: "Detalle FIFO", filas: fd, formatos: [F_FEC, F_TXT, F_TXT, F_GEN, F_FEC, F_GEN, F_NUM, F_EUR, F_TXT],
        anchos: [11, 14, 26, 9, 11, 9, 14, 13, 16], titulos: [0] });
    // --- Cartera
    const precio = new Map();
    for (const p of e.precios)
        precio.set(p.isin, p);
    const fc = [["ISIN", "Valor", "Fecha compra", "Fila RV", "Títulos", "Coste", "Coste medio", "Precio actual", "Valor actual (−1 € venta)", "Latente"]];
    const porIsin = new Map();
    for (const a of res.abiertos) {
        if (!porIsin.has(a.lote.op.isin))
            porIsin.set(a.lote.op.isin, []);
        porIsin.get(a.lote.op.isin).push(a);
    }
    const totales = [];
    porIsin.forEach((lista, isin) => {
        let q = 0, c = 0;
        for (const a of lista) {
            q += a.qty;
            c += a.coste;
            fc.push([isin, a.lote.op.valor, a.lote.op.fecha, a.lote.op.fila, a.qty, r2(a.coste), r2(a.coste / a.qty), "", "", ""]);
        }
        const p = precio.get(isin);
        const pr = p && p.precio > 0 ? p.precio : 0;
        totales.push([isin, nombreValor(e.ops, isin), "TOTAL", "", q, r2(c), r2(c / q), pr > 0 ? pr : "Sin precio",
            pr > 0 ? r2(q * pr - 1) : "", pr > 0 ? r2(q * pr - 1 - c) : ""]);
    });
    fc.push([]);
    fc.push(["Resumen por valor"]);
    const filaResumen = fc.length;
    fc.push(fc[0].slice());
    for (const t of totales)
        fc.push(t);
    hojas.push({ nombre: "Cartera", filas: fc, formatos: [F_TXT, F_TXT, F_FEC, F_GEN, F_NUM, F_EUR, F_EUR, F_EUR, F_EUR, F_EUR],
        anchos: [14, 26, 12, 8, 12, 13, 12, 12, 18, 12], titulos: [0, filaResumen - 1, filaResumen] });
    // --- Renta por año
    const anios = [];
    for (const v of res.ventas)
        if (anios.indexOf(v.anio) < 0)
            anios.push(v.anio);
    for (const r of rendTot)
        if (r.anio >= e.anioPartida && anios.indexOf(r.anio) < 0)
            anios.push(r.anio);
    anios.sort((a, b) => a - b);
    let pend = e.pendientes.slice();
    const anioHoy = anioDe(e.hoy);
    for (const anio of anios) {
        const f = [["Renta " + anio + " · Ganancias y pérdidas por transmisión de acciones (por ISIN, para Renta WEB)"], [],
            ["ISIN", "Valor", "Nº ventas", "Valor transmisión", "Valor adquisición", "Resultado", "  de ello ganancias", "  de ello pérdidas", "Pérdidas aplazadas 2 meses"]];
        const tit = [0, 2];
        const agr = new Map();
        for (const v of res.ventas) {
            if (v.anio !== anio)
                continue;
            if (!agr.has(v.op.isin))
                agr.set(v.op.isin, [0, 0, 0, 0, 0, 0]);
            const a = agr.get(v.op.isin);
            a[0] += 1;
            a[1] += v.transmision;
            a[2] += v.adquisicion;
            if (v.resultado >= 0)
                a[3] += v.resultado;
            else
                a[4] += v.resultado;
            if (v.aplazada < 0 && v.anioLibera !== anio)
                a[5] += v.aplazada;
        }
        const tot = [0, 0, 0, 0, 0, 0];
        agr.forEach((a, isin) => {
            f.push([isin, nombreValor(e.ops, isin), a[0], r2(a[1]), r2(a[2]), r2(a[1] - a[2]), r2(a[3]), r2(a[4]), a[5] < 0 ? r2(a[5]) : ""]);
            for (let i = 0; i < 6; i++)
                tot[i] += a[i];
        });
        f.push(["TOTAL", "", tot[0], r2(tot[1]), r2(tot[2]), r2(tot[1] - tot[2]), r2(tot[3]), r2(tot[4]), tot[5] < 0 ? r2(tot[5]) : ""]);
        tit.push(f.length - 1);
        let rendB = 0, ret = 0;
        const porTipo = new Map();
        for (const r of rendTot)
            if (r.anio === anio) {
                rendB += r.bruto;
                ret += r.retencion;
                if (!porTipo.has(r.tipo))
                    porTipo.set(r.tipo, [0, 0]);
                const t = porTipo.get(r.tipo);
                t[0] += r.bruto;
                t[1] += r.retencion;
            }
        f.push([]);
        f.push(["Rendimientos del capital mobiliario", "", "", "Bruto", "Retención"]);
        tit.push(f.length - 1);
        porTipo.forEach((t, tipo) => f.push([tipo, "", "", r2(t[0]), r2(t[1])]));
        f.push([]);
        if (anio < e.anioPartida) {
            f.push(["Ejercicio anterior al año de partida (" + e.anioPartida + "): ya declarado, no se calcula la compensación."]);
        }
        else {
            const ra = resumenAnio(anio, res.ventas, rendB, pend, e.anioPartida);
            f.push(["Base del ahorro (estimación)", "", "", "Importe"]);
            tit.push(f.length - 1);
            f.push(["Resultado de las ventas del año", "", "", r2(ra.gp)]);
            f.push(["Menos: pérdidas aplazadas por regla de 2 meses", "", "", r2(-ra.aplazadas)]);
            f.push(["Más: pérdidas aplazadas de años anteriores que se liberan", "", "", r2(ra.liberadas)]);
            f.push(["Ganancias/pérdidas computables", "", "", r2(ra.gpComputable)]);
            f.push(["Rendimientos (bruto)", "", "", r2(rendB)]);
            f.push(["Menos: compensación con pérdidas pendientes", "", "", r2(-ra.compPend)]);
            f.push(["Base liquidable del ahorro", "", "", r2(ra.base)]);
            f.push(["Cuota estimada (19/21/23/27/30 %)", "", "", r2(ra.cuota)]);
            tit.push(f.length - 1);
            f.push(["Retenciones ya practicadas (se descuentan después)", "", "", r2(ret)]);
            f.push(["Pérdidas pendientes al cerrar " + anio + ": " +
                    (ra.pendientesFinal.length ? ra.pendientesFinal.map((x) => x.anioOrigen + " → " + r2(x.importe) + " € (caduca " + (x.anioOrigen + 4) + ")").join("; ") : "ninguna")]);
            if (anio === anioHoy) {
                // Simulación de ventas marcadas en la hoja Precios
                const extra = res.ventas.slice();
                let simRes = 0;
                const lineas = [];
                porIsin.forEach((lista, isin) => {
                    const p = precio.get(isin);
                    if (!p || p.simular !== 1 || !(p.precio > 0))
                        return;
                    // títulos a simular (FIFO: primero los lotes más antiguos); 0 o vacío = todos
                    let total = 0;
                    for (const a of lista)
                        total += a.qty;
                    const objetivo = p.titulos && p.titulos > 0 && p.titulos < total ? p.titulos : total;
                    let q = 0, c = 0;
                    for (const a of lista) {
                        if (q >= objetivo - EPS)
                            break;
                        const toma = Math.min(a.qty, objetivo - q);
                        q += toma;
                        c += a.coste * toma / a.qty;
                    }
                    const pv = p.precioSim > 0 ? p.precioSim : p.precio;   // precio de venta para simular, si se ha puesto
                    const t = q * pv - 1;
                    simRes += t - c;
                    lineas.push([isin, nombreValor(e.ops, isin), q, r2(t), r2(c), r2(t - c)]);
                    const opSim = { fila: 0, fecha: e.hoy, isin: isin, valor: "", tipo: "V", cantidad: q, precio: pv, comision: 1, otros: 0, origen: "Sim", retSb: 0 };
                    extra.push({ op: opSim, anio: anio, qty: q, transmision: t, adquisicion: c, resultado: t - c, consumos: [], faltan: 0, aplazada: 0, anioLibera: 0, aviso: "" });
                });
                f.push([]);
                f.push(["Simulación: vender hoy lo marcado con 1 en la hoja Precios", "", "Títulos", "Valor transmisión", "Valor adquisición", "Resultado"]);
                tit.push(f.length - 1);
                if (lineas.length === 0)
                    f.push(["(no hay ninguna posición marcada con precio)"]);
                for (const l of lineas)
                    f.push(l);
                const rs = resumenAnio(anio, extra, rendB, pend, e.anioPartida);
                f.push(["Base liquidable con la simulación", "", "", r2(rs.base)]);
                f.push(["Cuota estimada con la simulación", "", "", r2(rs.cuota)]);
                f.push(["Ahorro de IRPF", "", "", r2(ra.cuota - rs.cuota)]);
                tit.push(f.length - 1);
                f.push(["Aviso: no recompres esos valores en los 2 meses siguientes a la venta o la pérdida quedará aplazada."]);
            }
            pend = ra.pendientesFinal;
        }
        hojas.push({ nombre: "Renta " + anio, filas: f, formatos: [F_TXT, F_TXT, F_GEN, F_EUR, F_EUR, F_EUR, F_EUR, F_EUR, F_EUR],
            anchos: [24, 26, 9, 16, 16, 13, 16, 16, 18], titulos: tit });
    }
    return hojas;
}
// ===== SERVIDOR DEL COMPLEMENTO "MIS STOCKS" PARA HOME ASSISTANT =====
// Sin dependencias externas: http + fs de Node. Datos en /data/db.json (entra en los backups de HA).
const VERSION = "1.0.46";
const http = require("http");
const fs = require("fs");
const path = require("path");

const DATA_DIR = process.env.MS_DATA_DIR || "/data";
const DB_FILE = path.join(DATA_DIR, "db.json");
const OPTIONS_FILE = path.join(DATA_DIR, "options.json");
const PUBLIC_DIR = path.join(__dirname, "public");
const SEED_FILE = path.join(__dirname, "seed.json");
const PORT = Number(process.env.MS_PORT || 8099);
function leerToken() {
  if (process.env.SUPERVISOR_TOKEN) return process.env.SUPERVISOR_TOKEN;
  // con s6-overlay v3 las variables del contenedor están aquí y no en el entorno del proceso
  for (const f of ["/run/s6/container_environment/SUPERVISOR_TOKEN", "/var/run/s6/container_environment/SUPERVISOR_TOKEN"]) {
    try { const t = fs.readFileSync(f, "utf8").trim(); if (t) return t; } catch (e) { /* no existe */ }
  }
  return "";
}
const TOKEN = leerToken();
const SOLO_INGRESS = !process.env.MS_DEV; // en HA solo se aceptan peticiones del proxy de ingress

function log(...a) { console.log(new Date().toISOString(), ...a); }

// ---------- opciones del complemento ----------
function leerOpciones() {
  let o = {};
  try { o = JSON.parse(fs.readFileSync(OPTIONS_FILE, "utf8")); } catch (e) { /* sin opciones */ }
  return {
    notify_service: (o.notify_service || "").replace(/^notify\./, "").trim(),
    minutos_precios: Math.max(5, Number(o.minutos_precios || 30)),
    sensores: o.sensores !== false,
    avisos: o.avisos !== false,
    subidaPct: Number(o.alerta_subida_pct === undefined ? 4 : o.alerta_subida_pct) || 0,
    bajadaPct: Number(o.alerta_bajada_pct || 0) || 0,
    ventanaMin: Math.max(5, Number(o.ventana_minutos || 30)),
    silencioDesde: /^\d{1,2}:\d{2}$/.test(o.silencio_desde || "") ? o.silencio_desde : "23:30",
    silencioHasta: /^\d{1,2}:\d{2}$/.test(o.silencio_hasta || "") ? o.silencio_hasta : "07:30",
  };
}
let OPC = leerOpciones();

// ---------- base de datos ----------
function dbVacia() {
  return { version: 1, ops: [], rend: [], valores: {}, pendientes: [], anioPartida: new Date().getFullYear(), precios: {}, avisos: {}, historial: {}, nextId: 1 };
}
let DB;
// Aviso de subida/bajada brusca: se configura en Ajustes y se guarda en db.json.
// La primera vez toma los valores de la Configuración del complemento.
function brusco() {
  if (!DB.brusco) DB.brusco = { sube: OPC.subidaPct > 0, baja: true, pct: OPC.subidaPct > 0 ? OPC.subidaPct : 4, min: OPC.ventanaMin };
  return DB.brusco;
}
function cargarDB() {
  if (fs.existsSync(DB_FILE)) {
    DB = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  } else if (fs.existsSync(SEED_FILE)) {
    DB = Object.assign(dbVacia(), JSON.parse(fs.readFileSync(SEED_FILE, "utf8")));
    guardarDB();
    log("Base de datos creada a partir de seed.json");
  } else {
    DB = dbVacia(); guardarDB();
  }
  const d = dbVacia();
  for (const k of Object.keys(d)) if (DB[k] === undefined) DB[k] = d[k];
  cargarDBNormalizar();
}
function guardarDB() {
  const tmp = DB_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(DB, null, 1));
  fs.renameSync(tmp, DB_FILE);
}

// Apuntes consolidados: los migrados de Mis Stocks.xlsx (ids < 20000) no se pueden borrar
function esConsolidado(x) { return !!x && (x.consolidado === true || Number(x.id) < 20000); }

// ---------- fechas ----------
function isoASerial(iso) { const [y, m, d] = iso.split("-").map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000) + 25569; }
function serialAIso(s) { return new Date((s - 25569) * 86400000).toISOString().slice(0, 10); }
function hoySerial() { const n = new Date(); return Math.round(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) / 86400000) + 25569; }
function fmtFecha(iso) { const [y, m, d] = iso.split("-"); return d + "/" + m + "/" + y; }
function eur(x) { return (Math.round(x * 100) / 100).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €"; }

// ---------- cálculo ----------
function precioEfectivo(isin) {
  const v = DB.valores[isin] || {};
  const p = DB.precios[isin];
  if (p && p.precio > 0) return { precio: p.precio, fuente: "auto", ts: p.ts, simbolo: p.simbolo, anterior: p.anterior || 0, anteriorDia: p.anteriorDia || 0, moneda: p.moneda || "", original: p.original || 0 };
  // sin precio automático, el que se haya puesto a mano en Renta hace de precio normal
  if (Number(v.simPrecio) > 0) return { precio: Number(v.simPrecio), fuente: "manual" };
  return { precio: 0, fuente: "" };
}
function entradas() {
  const ops = DB.ops.map(o => ({ fila: o.id, fecha: isoASerial(o.fecha), isin: o.isin, valor: o.valor, tipo: o.tipo,
    cantidad: Number(o.cantidad), precio: Number(o.precio), comision: Number(o.comision || 0), otros: Number(o.otros || 0),
    origen: o.origen || "Manual", retSb: Number(o.retSb || 0) }));
  const rend = DB.rend.map(r => ({ anio: Number(r.fecha.slice(0, 4)), tipo: r.tipo, bruto: Number(r.bruto), retencion: Number(r.retencion || 0) }));
  const isins = new Set(DB.ops.map(o => o.isin));
  const precios = [];
  for (const isin of isins) { const v = DB.valores[isin] || {}; precios.push({ isin, precio: precioEfectivo(isin).precio, precioSim: Number(v.simPrecio || 0), simular: Number(v.simular || 0), titulos: Number(v.simTitulos || 0) }); }
  return { ops, rend, precios, pendientes: DB.pendientes.map(p => ({ anioOrigen: Number(p.anioOrigen), importe: Number(p.importe) })),
    anioPartida: Number(DB.anioPartida), hoy: hoySerial() };
}
// En cada tabla que empieza con cabecera "ISIN","Valor", pone Valor delante de ISIN (hasta la siguiente fila vacía o de una sola celda)
function ponerValorAntesDeIsin(h) {
  let col = -1;
  for (const f of h.filas) {
    const i = f.findIndex((x, k) => x === "ISIN" && f[k + 1] === "Valor");
    if (i >= 0) { col = i; [f[i], f[i + 1]] = [f[i + 1], f[i]]; continue; }
    if (f.length <= 1) { col = -1; continue; }
    if (col >= 0 && f.length > col + 1 && f[col + 1] !== "") [f[col], f[col + 1]] = [f[col + 1], f[col]];
  }
  if (h.anchos) {
    const c = h.filas.map(f => f.indexOf("Valor")).find(i => i > 0 && h.filas.some(f => f[i + 1] === "ISIN"));
    if (c !== undefined) [h.anchos[c], h.anchos[c + 1]] = [h.anchos[c + 1], h.anchos[c]];
  }
}
function calcularTodo() {
  const e = entradas();
  const hojas = construirHojas(e);
  for (const h of hojas) for (const f of h.filas) for (let i = 0; i < f.length; i++) if (f[i] === "Fila RV") f[i] = "Nº op.";
  for (const h of hojas) ponerValorAntesDeIsin(h);
  const res = calcularFIFO(e.ops);
  // cartera por valor
  const porIsin = {};
  for (const a of res.abiertos) {
    const k = a.lote.op.isin;
    if (!porIsin[k]) porIsin[k] = { isin: k, valor: a.lote.op.valor, titulos: 0, coste: 0, lotes: [] };
    porIsin[k].titulos += a.qty; porIsin[k].coste += a.coste;
    porIsin[k].lotes.push({ fecha: serialAIso(a.lote.op.fecha), id: a.lote.op.fila, titulos: a.qty, coste: a.coste, precioCompra: a.lote.op.precio });
  }
  const cartera = Object.values(porIsin).map(c => {
    const p = precioEfectivo(c.isin);
    const v = DB.valores[c.isin] || {};
    const valorAct = p.precio > 0 ? c.titulos * p.precio : null;
    const ant = p.fuente === "auto" && p.anterior > 0 ? p.anterior : 0;
    const antDia = p.fuente === "auto" && p.anteriorDia > 0 ? p.anteriorDia : 0;
    return Object.assign(c, { precio: p.precio || null, fuente: p.fuente, moneda: p.moneda || "", original: p.original || 0, ts: p.ts || null, simbolo: v.simbolo || "",
      variacionPct: ant ? (p.precio / ant - 1) * 100 : null, variacionEur: ant ? c.titulos * (p.precio - ant) : null,
      diaPct: antDia ? (p.precio / antDia - 1) * 100 : null, diaEur: antDia ? c.titulos * (p.precio - antDia) : null,
      valorActual: valorAct, latente: valorAct === null ? null : valorAct - 1 - c.coste, simular: Number(v.simular || 0),
      alertaMin: v.alertaMin || null, alertaMax: v.alertaMax || null, simTitulos: Number(v.simTitulos || 0), simPrecio: Number(v.simPrecio || 0) });
  }).sort((a, b) => a.valor.localeCompare(b.valor));
  // resumen fiscal del año en curso
  const anio = new Date().getFullYear();
  let rendB = 0; for (const r of e.rend) if (r.anio === anio) rendB += r.bruto;
  for (const o of e.ops) if (o.tipo === "C" && o.origen.toLowerCase() === "saveback" && anioDe(o.fecha) === anio) rendB += o.cantidad * o.precio + o.retSb;
  let pend = e.pendientes.slice();
  // arrastre de pendientes desde el año de partida hasta el año en curso
  for (let y = e.anioPartida; y < anio; y++) {
    let rb = 0; for (const r of e.rend) if (r.anio === y) rb += r.bruto;
    for (const o of e.ops) if (o.tipo === "C" && o.origen.toLowerCase() === "saveback" && anioDe(o.fecha) === y) rb += o.cantidad * o.precio + o.retSb;
    pend = resumenAnio(y, res.ventas, rb, pend, e.anioPartida).pendientesFinal;
  }
  const ra = resumenAnio(anio, res.ventas, rendB, pend, e.anioPartida);
  const extra = res.ventas.slice();
  for (const c of cartera) if (c.simular === 1 && c.precio > 0) {
    // FIFO: los lotes ya vienen ordenados del más antiguo al más reciente
    const obj = c.simTitulos > 0 && c.simTitulos < c.titulos ? c.simTitulos : c.titulos;
    let q = 0, coste = 0;
    for (const l of c.lotes) { if (q >= obj - 1e-7) break; const toma = Math.min(l.titulos, obj - q); q += toma; coste += l.coste * toma / l.titulos; }
    const pv = c.simPrecio > 0 ? c.simPrecio : c.precio;   // precio de venta para simular, si se ha puesto
    const t = q * pv - 1;
    c.simResultado = t - coste; c.simTitulosEfectivos = q;
    extra.push({ op: { fila: 0, fecha: e.hoy, isin: c.isin, valor: c.valor, tipo: "V", cantidad: q, precio: pv, comision: 1, otros: 0, origen: "Sim", retSb: 0 },
      anio, qty: q, transmision: t, adquisicion: coste, resultado: t - coste, consumos: [], faltan: 0, aplazada: 0, anioLibera: 0, aviso: "" });
  }
  const rs = resumenAnio(anio, extra, rendB, pend, e.anioPartida);
  let latTot = 0, valTot = 0, costeTot = 0, latNeg = 0, varEur = 0, valAnt = 0, diaEur = 0, valAntDia = 0;
  for (const c of cartera) {
    costeTot += c.coste;
    if (c.valorActual !== null) { valTot += c.valorActual; latTot += c.latente; if (c.latente < 0) latNeg += c.latente; }
    if (c.variacionEur !== null) { varEur += c.variacionEur; valAnt += c.valorActual - c.variacionEur; }
    if (c.diaEur !== null) { diaEur += c.diaEur; valAntDia += c.valorActual - c.diaEur; }
  }
  const resumen = { anio, gananciaAnio: ra.gp, rendimientos: rendB, base: ra.base, cuota: ra.cuota, cuotaSimulada: rs.cuota,
    ahorroSimulacion: ra.cuota - rs.cuota, compensado: ra.compPend, pendientesFinal: ra.pendientesFinal, pendientesSimulacion: rs.pendientesFinal,
    valorCartera: valTot, costeCartera: costeTot, latente: latTot, latenteNegativo: latNeg,
    hoyEur: valAntDia > 0 ? diaEur : null, hoyPct: valAntDia > 0 ? diaEur / valAntDia * 100 : null,
    variacionDiaEur: valAnt > 0 ? varEur : null, variacionDiaPct: valAnt > 0 ? varEur / valAnt * 100 : null, sinPrecio: cartera.filter(c => !c.precio).map(c => c.valor) };
  const ventas = res.ventas.map(v => ({ id: v.op.fila, isin: v.op.isin, fecha: serialAIso(v.op.fecha), resultado: v.resultado, aplazada: v.aplazada }));
  // valores vigilados que no están en cartera (solo para alertas)
  const enCartera = new Set(cartera.map(c => c.isin));
  const vigilados = Object.keys(DB.valores).filter(k => DB.valores[k].vigilar && !enCartera.has(k)).map(k => {
    const v = DB.valores[k], p = precioEfectivo(k);
    const antDia = p.fuente === "auto" && p.anteriorDia > 0 ? p.anteriorDia : 0;
    return { isin: k, valor: v.nombre || k, precio: p.precio || null, fuente: p.fuente, moneda: p.moneda || "", original: p.original || 0, ts: p.ts || null,
      simbolo: v.simbolo || "", latente: null, diaPct: antDia ? (p.precio / antDia - 1) * 100 : null, alertaMin: v.alertaMin || null, alertaMax: v.alertaMax || null };
  });
  const alertas = cartera.concat(vigilados).filter(c => c.alertaMin || c.alertaMax || (DB.valores[c.isin] || {}).vigilar).map(c => ({
    clave: c.isin, nombre: c.valor, precio: c.precio, moneda: c.moneda, original: c.original, diaPct: c.diaPct, simbolo: c.simbolo,
    min: c.alertaMin, max: c.alertaMax, enCartera: enCartera.has(c.isin) })).sort((a, b) => a.nombre.localeCompare(b.nombre));
  return { hojas, cartera, resumen, ventas, vigilados, alertas };
}

// ---------- Home Assistant: sensores y notificaciones ----------
async function haPost(ruta, cuerpo) {
  if (!TOKEN) return false;
  try {
    const r = await fetch("http://supervisor/core/api/" + ruta, { method: "POST",
      headers: { Authorization: "Bearer " + TOKEN, "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });
    if (!r.ok) log("HA", ruta, r.status, await r.text());
    return r.ok;
  } catch (e) { log("HA error", ruta, e.message); return false; }
}
async function notificar(titulo, mensaje, canal) {
  log("AVISO:", titulo, "-", mensaje);
  if (!OPC.avisos) return;
  // En la app de Android, "channel" crea un canal propio de notificación al que se le puede poner un sonido distinto
  if (OPC.notify_service) await haPost("services/notify/" + OPC.notify_service, { title: titulo, message: mensaje,
    data: { channel: canal || "Mis Stocks", importance: "high", notification_icon: "mdi:chart-line", tag: "mis_stocks_" + Date.now() } });
  else await haPost("services/persistent_notification/create", { title: titulo, message: mensaje });
}
function sensor(id, estado, nombre, extra) {
  return haPost("states/sensor.mis_stocks_" + id, { state: estado === null ? "unknown" : Math.round(estado * 100) / 100,
    attributes: Object.assign({ friendly_name: "Mis Stocks · " + nombre, unit_of_measurement: "€", device_class: "monetary", state_class: "measurement", icon: "mdi:chart-line" }, extra || {}) });
}
async function publicarSensores(calc) {
  if (!OPC.sensores || !TOKEN) return;
  const r = calc.resumen;
  const porValor = {};
  for (const c of calc.cartera) porValor[c.valor] = c.latente === null ? "sin precio" : Math.round(c.latente * 100) / 100;
  const varPorValor = {};
  for (const c of calc.cartera) if (c.variacionPct !== null) varPorValor[c.valor] = Math.round(c.variacionPct * 100) / 100;
  await sensor("valor_cartera", r.valorCartera, "Valor cartera", { coste: Math.round(r.costeCartera * 100) / 100, sin_precio: r.sinPrecio,
    variacion_semana_eur: r.variacionDiaEur === null ? null : Math.round(r.variacionDiaEur * 100) / 100,
    variacion_semana_pct: r.variacionDiaPct === null ? null : Math.round(r.variacionDiaPct * 100) / 100, variacion_semana_por_valor: varPorValor });
  await sensor("latente", r.latente, "Plusvalía latente", { por_valor: porValor, minusvalias_latentes: Math.round(r.latenteNegativo * 100) / 100 });
  await sensor("ganancia_anio", r.gananciaAnio, "Ganancia ventas " + r.anio);
  await sensor("base_ahorro", r.base, "Base del ahorro " + r.anio, { rendimientos: Math.round(r.rendimientos * 100) / 100, compensado: Math.round(r.compensado * 100) / 100 });
  await sensor("cuota_estimada", r.cuota, "Cuota IRPF ahorro " + r.anio);
  await sensor("ahorro_simulacion", r.ahorroSimulacion, "Ahorro si vendo lo marcado");
}
function yaAvisado(clave) { return DB.avisos[clave]; }
function marcarAvisado(clave) { DB.avisos[clave] = new Date().toISOString(); guardarDB(); }
// ¿Estamos en horario de silencio (hora de Madrid)?
function enSilencio() {
  const t = Date.now(), loc = new Date(t + offsetMadridMs(t));
  const min = loc.getUTCHours() * 60 + loc.getUTCMinutes();
  const m = (s) => { const [h, mm] = s.split(":").map(Number); return h * 60 + mm; };
  const a = m(OPC.silencioDesde), b = m(OPC.silencioHasta);
  if (a === b) return false;
  return a < b ? (min >= a && min < b) : (min >= a || min < b);
}
async function revisarAvisos(calc) {
  const hoy = new Date().toISOString().slice(0, 10);
  const silencio = enSilencio();
  // alertas de precio (no se envían en horario de silencio)
  const seguidos = calc.cartera.concat(calc.vigilados || []);
  for (const c of seguidos) {
    if (silencio) break;
    if (!c.precio) continue;
    if (c.alertaMin && c.precio <= c.alertaMin && !yaAvisado("min:" + c.isin + ":" + hoy)) {
      marcarAvisado("min:" + c.isin + ":" + hoy);
      await notificar("Mis Stocks: " + c.valor, c.valor + " está a " + c.precio.toFixed(4) + " €, por debajo de tu alerta (" + c.alertaMin + " €).", "Mis Stocks · Umbrales");
    }
    if (c.alertaMax && c.precio >= c.alertaMax && !yaAvisado("max:" + c.isin + ":" + hoy)) {
      marcarAvisado("max:" + c.isin + ":" + hoy);
      await notificar("Mis Stocks: " + c.valor, c.valor + " está a " + c.precio.toFixed(4) + " €, por encima de tu alerta (" + c.alertaMax + " €).", "Mis Stocks · Umbrales");
    }
  }
  // subidas / bajadas bruscas dentro de la ventana (no se envían en horario de silencio)
  // Solo valores en cartera; independiente de las alertas de precio y de los vigilados.
  // Mismo umbral para subir y bajar (si alerta_bajada_pct es 0, usa alerta_subida_pct).
  const B = brusco(), ventana = B.min;
  const pctSube = B.sube ? B.pct : 0, pctBaja = B.baja ? B.pct : 0;
  for (const c of calc.cartera) {
    if (silencio) break;
    const h = (DB.historial[c.isin] || []).filter(x => Date.now() - x[0] <= ventana * 60000).sort((a, b) => a[0] - b[0]);
    if (h.length < 2 || c.fuente !== "auto") continue;
    const actual = h[h.length - 1][1];
    const min = Math.min(...h.map(x => x[1])), max = Math.max(...h.map(x => x[1]));
    const sube = (actual / min - 1) * 100, baja = (actual / max - 1) * 100;
    // Puede avisar varias veces al día: tras un aviso, espera una ventana completa antes del siguiente del mismo valor
    const reciente = (k) => DB.avisos[k] && Date.now() - Date.parse(DB.avisos[k]) < ventana * 60000;
    if (pctSube > 0 && sube >= pctSube && !reciente("sube:" + c.isin)) {
      marcarAvisado("sube:" + c.isin);
      await notificar("Mis Stocks: " + c.valor + " sube " + sube.toFixed(1) + " %",
        c.valor + " ha subido un " + sube.toFixed(1) + " % en menos de " + ventana + " min (de " + min.toFixed(2) + " € a " + actual.toFixed(2) + " €)." + (c.latente !== null && c.latente !== undefined ? " Latente: " + eur(c.latente) + "." : ""), "Mis Stocks · Subidas y bajadas");
    }
    if (pctBaja > 0 && -baja >= pctBaja && !reciente("baja:" + c.isin)) {
      marcarAvisado("baja:" + c.isin);
      await notificar("Mis Stocks: " + c.valor + " baja " + (-baja).toFixed(1) + " %",
        c.valor + " ha bajado un " + (-baja).toFixed(1) + " % en menos de " + ventana + " min (de " + max.toFixed(2) + " € a " + actual.toFixed(2) + " €).", "Mis Stocks · Subidas y bajadas");
    }
  }
  // recordatorio de diciembre: minusvalías latentes
  const ahora = new Date();
  if (ahora.getMonth() === 11 && ahora.getDate() <= 20 && calc.resumen.latenteNegativo < -100 && !yaAvisado("dic:" + ahora.getFullYear())) {
    marcarAvisado("dic:" + ahora.getFullYear());
    await notificar("Mis Stocks: cierre fiscal", "Tienes " + eur(calc.resumen.latenteNegativo) + " en minusvalías latentes. Si quieres aprovecharlas en la Renta " + ahora.getFullYear() + ", vende antes del 31/12 y no recompres en 2 meses.");
  }
}
async function avisoVentaConPerdida(op, calc) {
  const v = calc.ventas.find(x => x.id === op.id);
  if (!v || v.resultado >= 0) return;
  const lim = serialAIso(sumaMeses(isoASerial(op.fecha), 2));
  await notificar("Mis Stocks: regla de los 2 meses",
    "Venta de " + op.valor + " con pérdida (" + eur(v.resultado) + "). No compres " + op.valor + " hasta después del " + fmtFecha(lim) +
    " o la pérdida quedará aplazada. Revisa también compras de los 2 meses anteriores y el plan de ahorro/saveback.");
}

// ---------- precios (Yahoo Finance, aproximados) ----------
// ---- hora de Madrid
function offsetMadridMs(t) {
  // Hora peninsular: UTC+1, y UTC+2 desde el último domingo de marzo hasta el último de octubre (cambio a la 01:00 UTC)
  const y = new Date(t).getUTCFullYear();
  const ultDom = (mes) => { const d = new Date(Date.UTC(y, mes + 1, 0)); return Date.UTC(y, mes, d.getUTCDate() - d.getUTCDay(), 1); };
  return (t >= ultDom(2) && t < ultDom(9) ? 2 : 1) * 3600000;
}
// Último instante "23:00 de Madrid" anterior o igual a t
function ultimas23(t) {
  const off = offsetMadridMs(t);
  const local = new Date(t + off);                       // hora de Madrid expresada en campos UTC
  let c = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 23, 0, 0) - off;
  if (c > t) c -= 86400000;
  return c - (offsetMadridMs(c) - off);                  // corrige cambio de hora
}
// Días en que no abre la bolsa de Trade Republic (Lang & Schwarz), aunque Nueva York sí abra: fines de semana,
// 1 de enero, Viernes Santo, Lunes de Pascua, 1 de mayo, 24, 25, 26 y 31 de diciembre
function bolsaCerrada(t) {
  const d = new Date(t + offsetMadridMs(t)), y = d.getUTCFullYear();
  if ([0, 6].includes(d.getUTCDay())) return true;
  if (["01-01", "05-01", "12-24", "12-25", "12-26", "12-31"].includes(d.toISOString().slice(5, 10))) return true;
  // Domingo de Pascua (algoritmo gregoriano)
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  const pascua = Date.UTC(y, Math.floor(n / 31) - 1, n % 31 + 1), dia = Date.UTC(y, d.getUTCMonth(), d.getUTCDate());
  return dia === pascua - 2 * 86400000 || dia === pascua + 86400000;
}
// Últimas 23:00 de un día con bolsa en Trade Republic: el lunes (y el fin de semana) la referencia es el viernes, si no fue festivo
function ref23(t) {
  let c = ultimas23(t);
  while (bolsaCerrada(c)) c = ultimas23(c - 3600000);
  return c;
}
// La misma hora de Madrid, 7 días antes (también si por medio cambia la hora)
function hace7dias(t) {
  const u = t - 7 * 86400000;
  return u + offsetMadridMs(t) - offsetMadridMs(u);
}
// Yahoo marca cada barra con su hora de inicio: la que cierra a las 23:00 es la de las 22:45
const BARRA = 15 * 60000;
// Serie intradía (15 min) con pre y post mercado de los últimos 10 días: [[ms, cierre], ...]
async function serie(simbolo) {
  const fin = Math.floor(Date.now() / 1000), ini = fin - 10 * 86400;
  const url = "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(simbolo) +
    "?period1=" + ini + "&period2=" + fin + "&interval=15m&includePrePost=true";
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (HomeAssistant MisStocks)" } });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const j = await r.json();
  const r0 = j && j.chart && j.chart.result && j.chart.result[0];
  if (!r0) throw new Error("sin datos");
  const ts = r0.timestamp || [], cl = (r0.indicators && r0.indicators.quote && r0.indicators.quote[0] && r0.indicators.quote[0].close) || [];
  const out = [];
  for (let i = 0; i < ts.length; i++) if (cl[i] > 0) out.push([ts[i] * 1000, cl[i]]);
  return { puntos: out, moneda: r0.meta && r0.meta.currency, regular: r0.meta && r0.meta.regularMarketPrice };
}
function valorEn(puntos, t) {
  let v = 0;
  for (const p of puntos) { if (p[0] <= t) v = p[1]; else break; }
  return v;
}
async function yahoo(simbolo) {
  const url = "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(simbolo) + "?range=1mo&interval=1d";
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (HomeAssistant MisStocks)" } });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const j = await r.json();
  const m = j && j.chart && j.chart.result && j.chart.result[0] && j.chart.result[0].meta;
  if (!m || !(m.regularMarketPrice > 0)) throw new Error("sin precio");
  // referencia semanal: cierre de hace 5 sesiones
  // la última barra es la sesión actual (o la última sesión si hoy no hay mercado)
  let ref = 0, refDia = 0;
  try {
    const r0 = j.chart.result[0];
    const cierres = (r0.indicators.quote[0].close || []).filter(x => x > 0);
    if (cierres.length >= 6) ref = cierres[cierres.length - 6];
    if (cierres.length >= 2) refDia = cierres[cierres.length - 2];
  } catch (e) { /* sin histórico */ }
  return { precio: m.regularMarketPrice, moneda: m.currency, anterior: ref, anteriorDia: refDia };
}
// Busca en Yahoo el símbolo de un ISIN (prefiere la bolsa de origen en EE. UU. o el símbolo sin sufijo)
async function buscarSimbolo(isin) {
  const url = "https://query2.finance.yahoo.com/v1/finance/search?q=" + encodeURIComponent(isin) + "&quotesCount=10&newsCount=0";
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (HomeAssistant MisStocks)" } });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const j = await r.json();
  const q = (j.quotes || []).filter(x => x.symbol && ["EQUITY", "ETF", "MUTUALFUND"].includes(x.quoteType));
  if (!q.length) return "";
  const ee = ["NMS", "NYQ", "NGM", "NCM", "ASE", "PCX", "BTS"];
  return (q.find(x => ee.includes(x.exchange)) || q.find(x => !x.symbol.includes(".")) || q[0]).symbol;
}
// Búsqueda por nombre o ISIN en Yahoo (da símbolo; ISIN solo si se buscó por ISIN)
async function buscarYahoo(q, esIsin) {
  const r = await fetch("https://query2.finance.yahoo.com/v1/finance/search?q=" + encodeURIComponent(q) + "&quotesCount=8&newsCount=0", { headers: { "User-Agent": "Mozilla/5.0 (HomeAssistant MisStocks)" }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error("Yahoo: HTTP " + r.status);
  const j = await r.json();
  return (j.quotes || []).filter(x => x.symbol && ["EQUITY", "ETF", "MUTUALFUND", "INDEX", "CRYPTOCURRENCY"].includes(x.quoteType))
    .map(x => ({ simbolo: x.symbol, nombre: x.longname || x.shortname || x.symbol, bolsa: x.exchDisp || x.exchange || "", isin: esIsin ? q.toUpperCase() : "" }));
}
// Búsqueda por nombre o ISIN en onvista.de (da nombre e ISIN de acciones, ETF, fondos y bonos)
async function buscarOnvista(q) {
  const r = await fetch("https://api.onvista.de/api/v1/instruments/search/facet?perType=8&searchValue=" + encodeURIComponent(q), { headers: { "User-Agent": "Mozilla/5.0 (HomeAssistant MisStocks)", "Accept": "application/json" }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const j = await r.json();
  const tipos = { STOCK: "Acción", ETF: "ETF", FUND: "Fondo", BOND: "Bono", ETC: "ETC" };
  const out = [], vistos = new Set();
  for (const f of j.facets || []) for (const x of f.results || []) {
    const isin = String(x.isin || "").toUpperCase();
    if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin) || !tipos[x.entityType] || vistos.has(isin)) continue;
    vistos.add(isin);
    out.push({ simbolo: "", nombre: x.name || isin, bolsa: tipos[x.entityType], isin, sym: String(x.symbol || "").toUpperCase() });
  }
  return out.slice(0, 10);
}
async function completarSimbolos(isins) {
  let cambios = false;
  for (const isin of isins) {
    const v = DB.valores[isin] || (DB.valores[isin] = { simbolo: "", simular: 0 });
    if (v.simbolo) continue;
    if (v.simboloBuscado && Date.now() - Date.parse(v.simboloBuscado) < 24 * 3600e3) continue;
    v.simboloBuscado = new Date().toISOString(); cambios = true;
    try {
      const sym = await buscarSimbolo(isin);
      if (sym) { v.simbolo = sym; v.simboloAuto = true; log("Símbolo encontrado para", isin, "→", sym); }
      else log("Sin símbolo en Yahoo para", isin);
    } catch (e) { log("Búsqueda de símbolo", isin, e.message); }
  }
  if (cambios) guardarDB();
}
const cacheSerieFx = {};
// Tipo de cambio (moneda por 1 €) en el instante t, con su divisor (peniques → libras)
async function fxEn(moneda, t) {
  if (!moneda || moneda === "EUR") return { fx: 1, div: 1 };
  let div = 1, mon = moneda;
  if (moneda === "GBp" || moneda === "GBX") { div = 100; mon = "GBP"; }
  if (moneda === "ZAc") { div = 100; mon = "ZAR"; }
  const ahora = Date.now();
  if (!cacheSerieFx[mon] || ahora - cacheSerieFx[mon].ts > 10 * 60000) cacheSerieFx[mon] = { s: (await serie("EUR" + mon + "=X")).puntos, ts: ahora };
  const s = cacheSerieFx[mon].s;
  const fx = (t ? valorEn(s, t) : 0) || (s.length ? s[s.length - 1][1] : 0);
  if (!(fx > 0)) throw new Error("sin cambio " + mon);
  return { fx, div };
}
// Cambio (moneda por 1 €) de un día: el oficial del BCE de esa fecha (o del último día hábil anterior); si falla, el cierre de Yahoo
const cacheCambio = {};
async function cambioDia(moneda, fecha) {
  if (moneda === "EUR") return { cambio: 1, fecha, fuente: "" };
  const hoy = new Date().toISOString().slice(0, 10), f = fecha > hoy ? hoy : fecha, k = moneda + f;
  const c = cacheCambio[k];
  if (c && (f < hoy || Date.now() - c.ts < 30 * 60000)) return c.v;
  let v;
  try {
    const r = await fetch("https://api.frankfurter.dev/v1/" + f + "?base=EUR&symbols=" + moneda, { headers: { "User-Agent": "Mozilla/5.0 (HomeAssistant MisStocks)" }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const j = await r.json(), x = Number(j.rates && j.rates[moneda]);
    if (!(x > 0)) throw new Error("sin datos");
    v = { cambio: x, fecha: j.date, fuente: "BCE" };
  } catch (e) {
    log("Cambio BCE", moneda, f, e.message);
    try {
      const fin = Date.parse(f + "T00:00:00Z") / 1000 + 86400;
      const r = await fetch("https://query1.finance.yahoo.com/v8/finance/chart/EUR" + moneda + "=X?period1=" + (fin - 8 * 86400) + "&period2=" + fin + "&interval=1d", { headers: { "User-Agent": "Mozilla/5.0 (HomeAssistant MisStocks)" }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const r0 = (await r.json()).chart.result[0], cl = r0.indicators.quote[0].close;
      let i = cl.length - 1; while (i >= 0 && !(cl[i] > 0)) i--;
      if (i < 0) throw new Error("sin datos");
      v = { cambio: Math.round(cl[i] * 10000) / 10000, fecha: new Date((r0.timestamp[i] + 7200) * 1000).toISOString().slice(0, 10), fuente: "Yahoo" };
    } catch (e2) { log("Cambio Yahoo", moneda, f, e2.message); throw new Error("No he podido obtener el cambio: escríbelo a mano"); }
  }
  cacheCambio[k] = { v, ts: Date.now() };
  return v;
}
const cacheFx = {};
async function aEuros(precio, moneda) {
  if (!moneda || moneda === "EUR") return precio;
  let div = 1, mon = moneda;
  if (moneda === "GBp" || moneda === "GBX") { div = 100; mon = "GBP"; }
  if (moneda === "ZAc") { div = 100; mon = "ZAR"; }
  const ahora = Date.now();
  if (!cacheFx[mon] || ahora - cacheFx[mon].ts > 30 * 60000) cacheFx[mon] = { v: (await yahoo("EUR" + mon + "=X")).precio, ts: ahora };
  return precio / div / cacheFx[mon].v;
}
// ---- Lang & Schwarz: solo para valores cuya bolsa de Yahoo cierra antes de las 23:00 (Londres, Fráncfort, Madrid…).
// Da el precio medio en € por ISIN, de 7:30 a 23:00, como Trade Republic.
const BOLSA_EUROPA = /\.(L|IL|DE|F|SG|MU|BE|DU|HM|HA|PA|MC|AS|BR|MI|LS|SW|ST|CO|HE|OL|VI|IR|WA)$/i;
const cacheLS = {};
async function lsJson(ruta) {
  const r = await fetch("https://www.ls-tc.de/_rpc/json/" + ruta, { headers: { "User-Agent": "Mozilla/5.0 (HomeAssistant MisStocks)", "Accept": "application/json" }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error("L&S: HTTP " + r.status);
  return r.json();
}
const diaMadrid = t => new Date(t + offsetMadridMs(t)).toISOString().slice(0, 10);
async function lsPrecio(isin, ahora) {
  if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin)) return null;
  const c = cacheLS[isin] || (cacheLS[isin] = { id: 0, sinDatos: 0, tsHist: 0, diario: {} });
  if (!c.id) {
    if (ahora - c.sinDatos < 24 * 3600e3) return null;
    const lista = await lsJson(".lstc/instrument/search/main?q=" + isin + "&localeId=2");
    const x = (Array.isArray(lista) ? lista : []).find(i => i.isin === isin);
    if (!x) { c.sinDatos = ahora; return null; }
    c.id = x.instrumentId;
  }
  const url = n => "instrument/chart/dataForInstrument?container=chart1&instrumentId=" + c.id + "&marketId=1&quotetype=mid&series=" + n + "&localeId=2";
  const datos = (j, n) => ((j && j.series && j.series[n] && j.series[n].data) || []).filter(p => p[1] > 0);
  if (ahora - c.tsHist > 3 * 3600e3) {
    const d = {};
    // un punto por día a las 00:00; el del día en curso no es un cierre, así que se descarta
    for (const p of datos(await lsJson(url("history")), "history").slice(-60)) {
      const dia = new Date(p[0]).toISOString().slice(0, 10);
      if (p[0] % 86400000 === 0 && dia < diaMadrid(ahora)) d[dia] = p[1];
    }
    c.diario = d; c.tsHist = ahora;
  }
  // las horas intradía vienen en hora local alemana, como si fuera UTC; el fin de semana no cuenta
  const intra = datos(await lsJson(url("intraday")), "intraday")
    .filter(p => ![0, 6].includes(new Date(p[0]).getUTCDay()))
    .map(p => [p[0] - offsetMadridMs(p[0] - 3600000), p[1]]);
  // cierres de las 23:00 vistos por el propio complemento
  if (!DB.cierresLS) DB.cierresLS = {};
  const vistos = DB.cierresLS[isin] || (DB.cierresLS[isin] = {});
  const cierre = t => {
    const u = intra.filter(p => p[0] <= t && p[0] > t - 3600000).pop();
    if (u) vistos[diaMadrid(t)] = u[1];
    for (let i = 0; i < 6; i++) { const d = diaMadrid(t - i * 86400000), x = vistos[d] || c.diario[d]; if (x > 0) return x; }
    return 0;
  };
  const t23 = ref23(ahora), antDia = cierre(t23), ant = cierre(ref23(hace7dias(ahora)));
  for (const d of Object.keys(vistos).sort().slice(0, -10)) delete vistos[d];
  const hoy = intra.filter(p => p[0] > t23);
  const precio = hoy.length ? hoy[hoy.length - 1][1] : antDia;
  if (!(precio > 0) || !(antDia > 0)) throw new Error("L&S: sin precio");
  return { precio, antDia, ant, puntos: intra };
}
let actualizando = false;
async function actualizarPrecios() {
  if (actualizando) return { ok: false, motivo: "ya en curso" };
  actualizando = true;
  const errores = [];
  try {
    const calc0 = calcularTodo();
    await completarSimbolos(calc0.cartera.map(c => c.isin).concat(calc0.vigilados.filter(c => /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(c.isin)).map(c => c.isin)));
    for (const c of calc0.cartera.concat(calc0.vigilados)) {
      const sim = (DB.valores[c.isin] || {}).simbolo;
      if (!sim) continue;
      try {
        const sr = await serie(sim);
        if (!sr.puntos.length) throw new Error("sin precio");
        const ahora = Date.now(), r23 = ref23(ahora), t23 = r23 - BARRA, t23s = ref23(hace7dias(ahora)) - BARRA;
        const ult = sr.puntos[sr.puntos.length - 1];
        const fxA = await fxEn(sr.moneda, 0), fxD = await fxEn(sr.moneda, t23), fxS = await fxEn(sr.moneda, t23s);
        const q = { precio: ult[1], moneda: sr.moneda };
        let p = ult[1] / fxA.div / fxA.fx;
        const vD = valorEn(sr.puntos, t23), vS = valorEn(sr.puntos, t23s);
        let antDia = vD > 0 ? vD / fxD.div / fxD.fx : 0;
        let ant = vS > 0 ? vS / fxS.div / fxS.fx : 0;
        let barras = sr.puntos.map(b => [b[0], b[1] / fxA.div / fxA.fx]), fuente = "Yahoo";
        if (BOLSA_EUROPA.test(sim)) {
          let ls = null;
          try { ls = await lsPrecio(c.isin, ahora); }
          catch (e) {
            // un fallo suelto no cambia de fuente: se conserva el último precio de L&S hasta 2 horas
            const u = DB.precios[c.isin];
            if (u && u.fuente === "L&S" && ahora - Date.parse(u.ts) < 2 * 3600e3) throw e;
            errores.push(c.valor + ": " + e.message + " (se usa Yahoo)");
          }
          if (ls) { p = ls.precio; antDia = ls.antDia; ant = ls.ant; barras = ls.puntos; fuente = "L&S"; }
        }
        // al cambiar de fuente, el historial anterior no es comparable (evita avisos bruscos falsos)
        if (((DB.precios[c.isin] || {}).fuente || "Yahoo") !== fuente) DB.historial[c.isin] = [];
        DB.precios[c.isin] = { precio: Math.round(p * 10000) / 10000, anterior: Math.round(ant * 10000) / 10000, anteriorDia: Math.round(antDia * 10000) / 10000, moneda: q.moneda, original: q.precio, simbolo: sim, fuente, ts: new Date().toISOString() };
        const hist = (DB.historial[c.isin] = (DB.historial[c.isin] || []).filter(x => Date.now() - x[0] < 24 * 3600e3));
        // barras de Yahoo de la ventana (convertidas con el cambio actual), para no perder picos entre lecturas
        const desde = Date.now() - brusco().min * 60000;
        for (const b of barras) if (b[0] >= desde && !hist.some(x => x[0] === b[0])) hist.push([b[0], b[1]]);
        hist.push([Date.now(), p]);
        hist.sort((a, b) => a[0] - b[0]);
      } catch (e) { errores.push(c.valor + " (" + sim + "): " + e.message); }
    }
    guardarDB();
    const calc = calcularTodo();
    await publicarSensores(calc);
    await revisarAvisos(calc);
  } finally { actualizando = false; }
  if (errores.length) log("Precios con error:", errores.join("; "));
  return { ok: true, errores };
}

// ---------- validación ----------
function num(x, def) { if (x === "" || x === null || x === undefined) return def; const n = Number(String(x).replace(",", ".")); return isNaN(n) ? def : n; }
function limpiarOp(b) {
  const o = { fecha: String(b.fecha || "").slice(0, 10), isin: String(b.isin || "").trim().toUpperCase(), valor: String(b.valor || "").trim(),
    tipo: String(b.tipo || "").toUpperCase(), cantidad: num(b.cantidad, 0), precio: num(b.precio, 0), comision: num(b.comision, 0),
    otros: num(b.otros, 0), origen: String(b.origen || "Manual"), retSb: num(b.retSb, 0), nota: String(b.nota || "") };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.fecha)) throw new Error("Fecha no válida");
  if (!o.isin) throw new Error("Falta el ISIN");
  if (o.tipo !== "C" && o.tipo !== "V") throw new Error("Tipo debe ser C o V");
  if (!(o.cantidad > 0)) throw new Error("Cantidad no válida");
  if (!(o.precio >= 0)) throw new Error("Precio no válido");
  if (!o.valor) { const p = DB.ops.find(x => x.isin === o.isin); o.valor = p ? p.valor : o.isin; }
  return o;
}
async function limpiarRend(b) {
  const r = { fecha: String(b.fecha || "").slice(0, 10), tipo: String(b.tipo || "Dividendos"), valor: String(b.valor || ""),
    bruto: num(b.bruto, 0), retencion: num(b.retencion, 0) };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.fecha)) throw new Error("Fecha no válida");
  if (r.tipo === "Dividendos" && (num(b.cantidad, 0) || num(b.dividendo, 0))) {
    // Dividendo: bruto = títulos × dividendo por título, pasado a € si viene en dólares
    r.cantidad = num(b.cantidad, 0); r.dividendo = num(b.dividendo, 0); r.moneda = b.moneda === "USD" ? "USD" : "EUR";
    if (!(r.cantidad > 0)) throw new Error("Cantidad de valores no válida");
    if (!(r.dividendo > 0)) throw new Error("Dividendo por valor no válido");
    let cambio = 1;
    if (r.moneda === "USD") { cambio = num(b.cambio, 0); if (!(cambio > 0)) cambio = (await cambioDia("USD", r.fecha)).cambio; r.cambio = cambio; }
    r.bruto = Math.round(r.cantidad * r.dividendo / cambio * 100 + 1e-7) / 100;
    if (!(r.bruto > 0)) throw new Error("El dividendo no llega a un céntimo");
  }
  if (!(r.bruto > 0)) throw new Error("Importe bruto no válido");
  if (r.retencion < 0 || r.retencion > r.bruto) throw new Error("Los impuestos no cuadran con el bruto");
  return r;
}

// ---------- CSV ----------
function csvHoja(h) {
  const fmt = (v, f) => {
    if (typeof v === "number") {
      if (f === F_FEC) return fmtFecha(serialAIso(v));
      return String(v).replace(".", ",");
    }
    const s = String(v === undefined ? "" : v);
    return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return "﻿" + h.filas.map(f => f.map((v, i) => fmt(v, h.formatos[i])).join(";")).join("\r\n");
}

// ---------- servidor HTTP ----------
function enviar(res, codigo, cuerpo, tipo) {
  res.writeHead(codigo, { "Content-Type": tipo || "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(typeof cuerpo === "string" || Buffer.isBuffer(cuerpo) ? cuerpo : JSON.stringify(cuerpo));
}
function leerCuerpo(req) {
  return new Promise((ok, ko) => {
    let d = ""; req.on("data", c => { d += c; if (d.length > 20e6) { ko(new Error("Demasiado grande")); req.destroy(); } });
    req.on("end", () => { try { ok(d ? JSON.parse(d) : {}); } catch (e) { ko(new Error("JSON no válido")); } });
  });
}

// ---------- Excel (xlsx) sin dependencias ----------
const zlib = require("zlib");
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function zip(ficheros) {
  const partes = [], central = []; let off = 0;
  for (const [nombre, texto] of ficheros) {
    const datos = Buffer.from(texto, "utf8"), comp = zlib.deflateRawSync(datos), nb = Buffer.from(nombre, "utf8"), crc = crc32(datos);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8);
    h.writeUInt16LE(0, 10); h.writeUInt16LE(0x21, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(datos.length, 22); h.writeUInt16LE(nb.length, 26); h.writeUInt16LE(0, 28);
    partes.push(h, nb, comp);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt16LE(0, 12); c.writeUInt16LE(0x21, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(datos.length, 24); c.writeUInt16LE(nb.length, 28);
    c.writeUInt32LE(off, 42); central.push(c, nb);
    off += 30 + nb.length + comp.length;
  }
  const cen = Buffer.concat(central), fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(ficheros.length, 8); fin.writeUInt16LE(ficheros.length, 10); fin.writeUInt32LE(cen.length, 12); fin.writeUInt32LE(off, 16);
  return Buffer.concat(partes.concat([cen, fin]));
}
const xe = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
function colL(i) { let s = ""; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
// estilos: 0 normal, 1 cabecera, 2 fecha, 3 euros, 4 cantidad, 5 euros negrita, 6 texto negrita; +7 / +14 = mismos con fondo de banda A / B
const XL_FMT = { txt: 0, cab: 1, fec: 2, eur: 3, num: 4, eurB: 5, txtB: 6 };
function hojaXml(h) {
  const filas = h.filas.map((f, r) => '<row r="' + (r + 1) + '">' + f.map((c, i) => {
    if (c === null || c === undefined || c === "") return "";
    const ref = colL(i) + (r + 1);
    let st = r === 0 && h.cabecera !== false ? XL_FMT.cab : XL_FMT[(h.estilos && h.estilos[r] && h.estilos[r][i]) || h.formatos[i] || "txt"];
    if (r > 0 && h.bandas && h.bandas[r]) st += h.bandas[r] * 7;
    if (c instanceof Date) c = (Date.UTC(c.getFullYear(), c.getMonth(), c.getDate()) / 86400000) + 25569;
    if (typeof c === "number" && isFinite(c)) return '<c r="' + ref + '" s="' + st + '"><v>' + Math.round(c * 1e8) / 1e8 + "</v></c>";
    return '<c r="' + ref + '" s="' + st + '" t="inlineStr"><is><t xml:space="preserve">' + xe(c) + "</t></is></c>";
  }).join("") + "</row>").join("");
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    (h.cabecera !== false ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : "") +
    "<cols>" + h.anchos.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join("") + "</cols>" +
    "<sheetData>" + filas + "</sheetData></worksheet>";
}
function libroXlsx(hojas) {
  const fuente = '<font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>';
  const fills = '<fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FF1F4E78"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8F1FA"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF4E0"/></patternFill></fill>';
  const base = [[0, 0, 0], [0, 2, 2], [164, 0, 0], [165, 0, 0], [166, 0, 0], [165, 1, 0], [0, 1, 0]]; // [numFmt, font, fill]
  const xfs = [];
  for (const banda of [0, 3, 4]) for (const [nf, fo, fi] of base) xfs.push('<xf numFmtId="' + nf + '" fontId="' + fo + '" fillId="' + (fi || banda) + '" borderId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>');
  const estilos = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="3"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="#,##0.00\\ &quot;€&quot;;[Red]\\-#,##0.00\\ &quot;€&quot;"/><numFmt numFmtId="166" formatCode="#,##0.######"/></numFmts>' +
    '<fonts count="3">' + fuente + '</fonts><fills count="5">' + fills + '</fills><borders count="1"><border/></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="' + xfs.length + '">' + xfs.join("") + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  const f = [
    ["[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      hojas.map((h, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join("") + "</Types>"],
    ["_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ["xl/workbook.xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      hojas.map((h, i) => '<sheet name="' + xe(h.nombre.slice(0, 31)) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join("") + "</sheets></workbook>"],
    ["xl/_rels/workbook.xml.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      hojas.map((h, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join("") +
      '<Relationship Id="rId' + (hojas.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
    ["xl/styles.xml", estilos],
  ];
  hojas.forEach((h, i) => f.push(["xl/worksheets/sheet" + (i + 1) + ".xml", hojaXml(h)]));
  return zip(f);
}
function excelMisStocks() {
  const calc = calcularTodo(), e = entradas(), res = calcularFIFO(e.ops);
  const vent = {}; for (const v of res.ventas) vent[v.op.fila] = v;
  const fecha = iso => new Date(iso + "T00:00:00");
  const r2 = x => Math.round(x * 100) / 100;
  // RV: como la hoja original, agrupada por valor y por fecha
  const ops = DB.ops.slice().sort((a, b) => a.valor.localeCompare(b.valor) || a.fecha.localeCompare(b.fecha) || a.id - b.id);
  const rv = { nombre: "RV", filas: [["Nombre", "ISIN", "Transacción", "Fecha", "Cantidad", "Precio", "Total ingresado", "Comisiones", "Otros gastos", "Origen", "Resultado", "Valor transmisión", "Valor adquisición", "Nota"]],
    formatos: ["txt", "txt", "txt", "fec", "num", "eur", "eur", "eur", "eur", "txt", "eurB", "eur", "eur", "txt"], anchos: [24, 15, 11, 11, 12, 11, 14, 11, 11, 10, 13, 16, 16, 30], bandas: [0] };
  let banda = 1, ant = null;
  for (const o of ops) {
    if (ant !== null && o.isin !== ant) banda = banda === 1 ? 2 : 1; ant = o.isin;
    const tot = o.cantidad * o.precio, v = vent[o.id];
    rv.filas.push([o.valor, o.isin, o.tipo, fecha(o.fecha), o.cantidad, o.precio, r2(tot), o.comision || 0, o.otros || 0, o.origen || "Manual",
      v ? r2(v.resultado) : "", v ? r2(v.transmision) : "", v ? r2(v.adquisicion) : (o.tipo === "C" ? r2(tot + (o.comision || 0) + (o.otros || 0)) : ""), o.nota || ""]);
    rv.bandas.push(banda);
  }
  // Rendimientos
  const rd = { nombre: "Rendimientos", filas: [["Fecha", "Tipo", "Valor / origen", "Cantidad", "Dividendo", "Moneda", "Cambio $/€", "Bruto", "Impuestos", "Limpio"]], formatos: ["fec", "txt", "txt", "num", "num", "txt", "num", "eur", "eur", "eur"], anchos: [11, 12, 26, 11, 11, 9, 11, 12, 12, 12] };
  for (const r of DB.rend.slice().sort((a, b) => a.fecha.localeCompare(b.fecha))) rd.filas.push([fecha(r.fecha), r.tipo, r.valor || "", r.cantidad || "", r.dividendo || "", r.dividendo ? (r.moneda === "USD" ? "$" : "€") : "", r.cambio || "", Number(r.bruto), Number(r.retencion || 0), r2(Number(r.bruto) - Number(r.retencion || 0))]);
  // Cartera
  const ca = { nombre: "Cartera", filas: [["Valor", "ISIN", "Títulos", "Coste", "Precio medio", "Precio actual", "Valor actual", "Desde compra"]], formatos: ["txt", "txt", "num", "eur", "eur", "eur", "eur", "eurB"], anchos: [24, 15, 12, 13, 13, 13, 14, 14] };
  for (const c of calc.cartera.slice().sort((a, b) => (b.valorActual || 0) - (a.valorActual || 0))) ca.filas.push([c.valor, c.isin, c.titulos, r2(c.coste), r2(c.coste / c.titulos), c.precio || "", c.valorActual === null ? "" : r2(c.valorActual), c.latente === null ? "" : r2(c.latente)]);
  const r = calc.resumen;
  ca.filas.push([]); ca.filas.push(["Total", "", "", r2(r.costeCartera), "", "", r2(r.valorCartera), r2(r.latente)]);
  ca.estilos = { [ca.filas.length - 1]: ["txtB", "txt", "txt", "eurB", "txt", "txt", "eurB", "eurB"] };
  // Renta del año
  const re = { nombre: "Renta " + r.anio, filas: [["Concepto", "Importe"],
    ["Ganancias por ventas", r2(r.gananciaAnio)], ["Rendimientos (intereses, dividendos, saveback)", r2(r.rendimientos)],
    ["Compensado con pérdidas de años anteriores", r2(-r.compensado)], ["Base del ahorro", r2(r.base)], ["Cuota estimada", r2(r.cuota)],
    ["Cuota si vendo lo marcado", r2(r.cuotaSimulada)], ["Ahorro si vendo lo marcado", r2(r.ahorroSimulacion)],
    ["Pérdidas pendientes al cerrar el año", r.pendientesFinal.length ? r.pendientesFinal.map(x => x.anioOrigen + ": " + eur(x.importe)).join(", ") : "ninguna"],
    [], ["Estimación de ayuda generada por Mis Stocks el " + fmtFecha(new Date().toISOString().slice(0, 10)) + ". No incluye deducción por doble imposición ni el resto de la declaración."]],
    formatos: ["txt", "eurB"], anchos: [48, 18] };
  return libroXlsx([rv, rd, ca, re]);
}

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };

const servidor = http.createServer(async (req, res) => {
  try {
    const ip = (req.socket.remoteAddress || "").replace("::ffff:", "");
    if (SOLO_INGRESS && ip !== "172.30.32.2" && ip !== "127.0.0.1") return enviar(res, 403, { error: "Solo accesible desde Home Assistant" });
    const url = new URL(req.url, "http://x");
    let p = url.pathname.replace(/\/+/g, "/");
    if (!p.startsWith("/api/")) {
      if (p === "/" || p === "") p = "/index.html";
      const f = path.join(PUBLIC_DIR, path.normalize(p).replace(/^(\.\.[/\\])+/, ""));
      if (!f.startsWith(PUBLIC_DIR) || !fs.existsSync(f)) return enviar(res, 404, "No encontrado", "text/plain");
      return enviar(res, 200, fs.readFileSync(f), MIME[path.extname(f)] || "application/octet-stream");
    }
    const m = req.method;
    if (p === "/api/estado" && m === "GET") {
      const calc = calcularTodo();
      return enviar(res, 200, { ops: DB.ops, rend: DB.rend, valores: DB.valores, pendientes: DB.pendientes, anioPartida: DB.anioPartida,
        precios: DB.precios, cartera: calc.cartera, resumen: calc.resumen, ventas: calc.ventas,
        alertas: calc.alertas, hojas: calc.hojas.map(h => h.nombre), version: VERSION, opciones: { silencio: OPC.silencioDesde + "–" + OPC.silencioHasta, notify: OPC.notify_service, minutos: OPC.minutos_precios, ha: !!TOKEN, brusco: brusco() } });
    }
    if (p === "/api/hoja" && m === "GET") {
      const h = calcularTodo().hojas.find(x => x.nombre === url.searchParams.get("nombre"));
      if (!h) return enviar(res, 404, { error: "Hoja no encontrada" });
      if (url.searchParams.get("csv")) {
        res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=\"" + h.nombre.replace(/[^\w ]/g, "") + ".csv\"" });
        return res.end(csvHoja(h));
      }
      return enviar(res, 200, h);
    }
    if (p === "/api/ops" && m === "POST") {
      const b = await leerCuerpo(req);
      const o = limpiarOp(b);
      let nuevo = false;
      if (b.id) { const i = DB.ops.findIndex(x => x.id === Number(b.id)); if (i < 0) throw new Error("No existe"); o.id = Number(b.id); DB.ops[i] = o; }
      else { o.id = DB.nextId++; DB.ops.push(o); nuevo = true; }
      if (!DB.valores[o.isin]) DB.valores[o.isin] = { simbolo: "", simular: 0 };
      guardarDB();
      const calc = calcularTodo();
      if (nuevo && o.tipo === "V") avisoVentaConPerdida(o, calc);
      publicarSensores(calc);
      if (!DB.valores[o.isin].simbolo) setTimeout(() => actualizarPrecios().catch(e => log("precios:", e.message)), 500);
      return enviar(res, 200, { ok: true, id: o.id });
    }
    let mm = p.match(/^\/api\/ops\/(\d+)$/);
    if (mm && m === "DELETE") {
      const o = DB.ops.find(x => x.id === Number(mm[1]));
      if (esConsolidado(o)) throw new Error("Operación consolidada: no se puede borrar");
      DB.ops = DB.ops.filter(x => x.id !== Number(mm[1])); guardarDB(); publicarSensores(calcularTodo()); return enviar(res, 200, { ok: true });
    }
    if (p === "/api/cambio" && m === "GET") {
      const f = String(url.searchParams.get("fecha") || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) throw new Error("Fecha no válida");
      return enviar(res, 200, await cambioDia("USD", f));
    }
    if (p === "/api/rend" && m === "POST") {
      const b = await leerCuerpo(req); const r = await limpiarRend(b);
      if (b.id) { const i = DB.rend.findIndex(x => x.id === Number(b.id)); if (i < 0) throw new Error("No existe"); r.id = Number(b.id); if (DB.rend[i].nota) r.nota = DB.rend[i].nota; DB.rend[i] = r; }
      else { r.id = DB.nextId++; DB.rend.push(r); }
      guardarDB(); publicarSensores(calcularTodo()); return enviar(res, 200, { ok: true, id: r.id });
    }
    mm = p.match(/^\/api\/rend\/(\d+)$/);
    if (mm && m === "DELETE") {
      const r = DB.rend.find(x => x.id === Number(mm[1]));
      if (esConsolidado(r)) throw new Error("Apunte consolidado: no se puede borrar");
      DB.rend = DB.rend.filter(x => x.id !== Number(mm[1])); guardarDB(); return enviar(res, 200, { ok: true });
    }
    if (p === "/api/ajustes" && m === "POST") {
      const b = await leerCuerpo(req);
      if (b.anioPartida !== undefined) DB.anioPartida = Number(b.anioPartida);
      if (Array.isArray(b.pendientes)) DB.pendientes = b.pendientes.filter(x => Number(x.importe) > 0).map(x => ({ anioOrigen: Number(x.anioOrigen), importe: num(x.importe, 0) }));
      if (b.valores) for (const isin of Object.keys(b.valores)) {
        const v = b.valores[isin], ant = DB.valores[isin] || {};
        DB.valores[isin] = Object.assign({}, ant, {
          simbolo: v.simbolo === undefined ? (ant.simbolo || "") : String(v.simbolo).trim(),
          simular: v.simular === undefined ? (ant.simular || 0) : (Number(v.simular) ? 1 : 0),
          alertaMin: v.alertaMin === undefined ? (ant.alertaMin || null) : (num(v.alertaMin, 0) || null),
          alertaMax: v.alertaMax === undefined ? (ant.alertaMax || null) : (num(v.alertaMax, 0) || null) });
      }
      guardarDB(); publicarSensores(calcularTodo()); return enviar(res, 200, { ok: true });
    }
    if (p === "/api/brusco" && m === "POST") {
      const b = await leerCuerpo(req), B = brusco();
      const pct = num(b.pct, 0), min = Math.round(num(b.min, 0));
      if (!(pct > 0 && pct <= 100)) throw new Error("El porcentaje debe estar entre 0 y 100");
      if (!(min >= 5 && min <= 1440)) throw new Error("Los minutos deben estar entre 5 y 1440");
      DB.brusco = { sube: !!Number(b.sube), baja: !!Number(b.baja), pct, min };
      guardarDB(); return enviar(res, 200, { ok: true, brusco: DB.brusco });
    }
    if (p === "/api/simular" && m === "POST") {
      const b = await leerCuerpo(req);
      const isin = String(b.isin || "");
      if (!isin) throw new Error("Falta el ISIN");
      const v = DB.valores[isin] || (DB.valores[isin] = { simbolo: "", simular: 0 });
      v.simular = Number(b.simular) ? 1 : 0;
      if (b.precio !== undefined) {
        const pv = num(b.precio, 0);
        if (pv > 0) v.simPrecio = pv; else delete v.simPrecio;
      }
      if (b.titulos !== undefined) v.simTitulos = Number(b.titulos) > 0 ? Number(b.titulos) : 0;
      guardarDB(); publicarSensores(calcularTodo());
      return enviar(res, 200, { ok: true });
    }
    if (p === "/api/precios" && m === "POST") return enviar(res, 200, await actualizarPrecios());
    if (p === "/api/probar" && m === "POST") {
      if (!OPC.notify_service) throw new Error("Falta notify_service en la Configuración del complemento");
      await notificar("Mis Stocks: prueba subidas", "Así sonará el aviso de subida o bajada brusca.", "Mis Stocks · Subidas y bajadas");
      await notificar("Mis Stocks: prueba umbrales", "Así sonará el aviso de precio mínimo o máximo.", "Mis Stocks · Umbrales");
      await notificar("Mis Stocks: prueba", "Así sonarán el resto de avisos (regla de 2 meses, cierre fiscal).", "Mis Stocks");
      return enviar(res, 200, { ok: true });
    }
    if (p === "/api/buscar" && m === "GET") {
      const q = String(url.searchParams.get("q") || "").trim();
      if (q.length < 2) return enviar(res, 200, { resultados: [] });
      const esIsin = /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(q.toUpperCase());
      const [ry, ro] = await Promise.allSettled([buscarYahoo(q, esIsin), buscarOnvista(q)]);
      const yahoo = ry.status === "fulfilled" ? ry.value : [];
      const onv = ro.status === "fulfilled" ? ro.value : [];
      if (ro.status === "rejected") log("onvista:", ro.reason && ro.reason.message);
      if (ry.status === "rejected") log("yahoo buscar:", ry.reason && ry.reason.message);
      if (ry.status === "rejected" && ro.status === "rejected") throw new Error("No se pudo buscar: " + ry.reason.message);
      // completa el ISIN de los de Yahoo cuando onvista trae el mismo símbolo
      for (const y of yahoo) if (!y.isin) { const o = onv.find(x => x.sym && x.sym === y.simbolo.split(".")[0].toUpperCase()); if (o) { y.isin = o.isin; if (!o.simbolo && !y.simbolo.includes(".")) o.simbolo = y.simbolo; } }
      // primero los que tienen ISIN (onvista), luego los de Yahoo con ISIN no repetido, al final los de Yahoo sin ISIN
      const vistos = new Set(onv.map(x => x.isin));
      const resultados = onv.concat(yahoo.filter(y => y.isin && !vistos.has(y.isin) && vistos.add(y.isin)), vistos.size ? [] : yahoo.filter(y => !y.isin));
      return enviar(res, 200, { resultados });
    }
    if (p === "/api/alerta" && m === "POST") {
      const b = await leerCuerpo(req);
      const clave = String(b.clave || (b.isin ? String(b.isin).toUpperCase() : (b.simbolo ? "Y:" + b.simbolo : ""))).trim();
      if (!clave) throw new Error("Falta el valor");
      const enCartera = calcularTodo().cartera.some(c => c.isin === clave);
      const v = DB.valores[clave] || (DB.valores[clave] = { simbolo: "", simular: 0 });
      v.vigilar = 1; if (!enCartera && b.nombre) v.nombre = String(b.nombre);
      if (b.simbolo && !v.simbolo) { v.simbolo = String(b.simbolo); v.simboloAuto = true; }
      if (b.min !== undefined) v.alertaMin = num(b.min, 0) || null;
      if (b.max !== undefined) v.alertaMax = num(b.max, 0) || null;
      guardarDB();
      if (!DB.precios[clave]) setTimeout(() => actualizarPrecios().catch(e => log("precios:", e.message)), 300);
      return enviar(res, 200, { ok: true, clave });
    }
    if (p === "/api/alerta" && m === "DELETE") {
      const clave = String(url.searchParams.get("clave") || "");
      const v = DB.valores[clave];
      if (v) {
        v.alertaMin = null; v.alertaMax = null;
        if (v.vigilar) { delete v.vigilar; if (!DB.ops.some(o => o.isin === clave)) { delete DB.valores[clave]; delete DB.precios[clave]; delete DB.historial[clave]; } }
      }
      guardarDB(); return enviar(res, 200, { ok: true });
    }
    if (p === "/api/excel" && m === "GET") {
      const buf = excelMisStocks();
      res.writeHead(200, { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Length": buf.length,
        "Content-Disposition": "attachment; filename=\"Mis_Stocks_" + new Date().toISOString().slice(0, 10) + ".xlsx\"" });
      return res.end(buf);
    }
    if (p === "/api/copia" && m === "GET") {
      res.writeHead(200, { "Content-Type": "application/json", "Content-Disposition": "attachment; filename=\"mis_stocks_" + new Date().toISOString().slice(0, 10) + ".json\"" });
      return res.end(JSON.stringify(DB, null, 1));
    }
    if (p === "/api/restaurar" && m === "POST") {
      const b = await leerCuerpo(req);
      if (!Array.isArray(b.ops) || !Array.isArray(b.rend)) throw new Error("La copia no tiene el formato esperado");
      fs.copyFileSync(DB_FILE, DB_FILE + ".antes_de_restaurar");
      DB = Object.assign(dbVacia(), b); cargarDBNormalizar(); guardarDB();
      return enviar(res, 200, { ok: true });
    }
    return enviar(res, 404, { error: "Ruta no encontrada" });
  } catch (e) {
    log("Error:", e.message);
    return enviar(res, 400, { error: e.message });
  }
});
function cargarDBNormalizar() {
  // hasta la 1.0.43 había un "precio manual" que sustituía al real; ahora solo es el precio de venta para simular
  for (const v of Object.values(DB.valores)) {
    if (Number(v.precioManual) > 0 && !(Number(v.simPrecio) > 0)) v.simPrecio = Number(v.precioManual);
    delete v.precioManual;
  }
  let max = 0; for (const x of DB.ops.concat(DB.rend)) max = Math.max(max, x.id || 0);
  DB.nextId = Math.max(DB.nextId || 1, max + 1);
}

cargarDB();
servidor.listen(PORT, () => log("Mis Stocks " + VERSION + " escuchando en el puerto " + PORT + (TOKEN ? " (conectado a Home Assistant)" : " (sin Home Assistant)")));
setTimeout(() => actualizarPrecios().catch(e => log("precios:", e.message)), 5000);
setInterval(() => actualizarPrecios().catch(e => log("precios:", e.message)), OPC.minutos_precios * 60000);
