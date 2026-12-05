// Tax invoice PDF, laid out after design/invoice-pdf-*.html (A4, px × 0.75 = pt).
// One template for all shapes: what differs (tax columns, totals, notes) is
// decided in model.ts. Server only — reads the font files from node_modules.

import path from "node:path";
import { Document, Font, Page, Path, StyleSheet, Svg, Text, View } from "@react-pdf/renderer";
import type { PdfModel } from "./model.ts";
import { MARK, WORDMARK } from "./logo.ts";

// Fontsource ships latin and latin-ext separately; ₹ is in latin-ext, so each
// family is a [latin, latin-ext] fallback pair.
const font = (pkg: string, subset: string, weight: number) =>
  path.join(process.cwd(), "node_modules/@fontsource", pkg, "files", `${pkg}-${subset}-${weight}-normal.woff`);
for (const subset of ["latin", "latin-ext"]) {
  Font.register({
    family: `Inter-${subset}`,
    fonts: [400, 600, 700].map((w) => ({ src: font("inter", subset, w), fontWeight: w })),
  });
  Font.register({
    family: `Fraunces-${subset}`,
    fonts: [600, 700].map((w) => ({ src: font("fraunces", subset, w), fontWeight: w })),
  });
}
Font.registerHyphenationCallback((w) => [w]); // never split words

const INTER = ["Inter-latin", "Inter-latin-ext"];
const FRAUNCES = ["Fraunces-latin", "Fraunces-latin-ext"];

const C = {
  navy: "#1B2A4A", goldInk: "#6E5710", cream: "#FAF7F0", ink: "#22262E",
  muted: "#6B7280", red: "#B42318", redSoft: "#FBEDEB", line: "#E7E2D6", lineSoft: "#F1EDE2",
};

// ponytail: printed constants from the mockup; move to settings if they ever change
const CONTACT = "contactus@triptoniq.com · +91 95601 18008 · www.triptoniq.com";
const BANK = [
  "TRIPTONIQ PRIVATE LIMITED",
  "HDFC Bank Limited · Ghaziabad – Indirapuram Branch",
];
// Kept out of the public repo. Throws so no invoice is ever stored without it.
function bankAccount() {
  const line = process.env.INVOICE_BANK_ACCOUNT;
  if (!line) throw new Error("INVOICE_BANK_ACCOUNT is not set");
  return line;
}

const s = StyleSheet.create({
  page: { paddingVertical: 34, paddingHorizontal: 40, fontFamily: INTER, fontSize: 9.4, color: C.ink },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start",
    borderBottomWidth: 2.25, borderBottomColor: C.navy, paddingBottom: 13, marginBottom: 13 },
  brand: { flexDirection: "row", alignItems: "center", gap: 9 },
  contact: { fontSize: 7.9, color: C.muted, marginTop: 2 },
  doctype: { alignItems: "flex-end" },
  doctypeB: { fontFamily: FRAUNCES, fontWeight: 700, fontSize: 15, color: C.navy, letterSpacing: 0.9 },
  doctypeS: { fontSize: 8.2, color: C.muted },
  meta: { flexDirection: "row", borderWidth: 0.75, borderColor: C.line, borderRadius: 6, marginBottom: 12 },
  metaCell: { flex: 1, paddingVertical: 7, paddingHorizontal: 9, borderRightWidth: 0.75, borderRightColor: C.line },
  label: { fontSize: 7.1, letterSpacing: 0.6, color: C.muted, fontWeight: 600, textTransform: "uppercase", marginBottom: 2 },
  bold: { fontWeight: 700 },
  parties: { flexDirection: "row", gap: 10, marginBottom: 12 },
  party: { flex: 1, borderWidth: 0.75, borderColor: C.line, borderRadius: 6, paddingVertical: 9, paddingHorizontal: 10 },
  h4: { fontSize: 7.5, letterSpacing: 0.75, color: C.goldInk, fontWeight: 700, marginBottom: 4 },
  partyName: { fontSize: 10.1, fontWeight: 700 },
  th: { flexDirection: "row", backgroundColor: C.navy, color: "#fff", fontSize: 7.9, fontWeight: 700, letterSpacing: 0.4 },
  tr: { flexDirection: "row", borderBottomWidth: 0.75, borderBottomColor: C.lineSoft },
  cell: { paddingVertical: 6, paddingHorizontal: 7 },
  num: { textAlign: "right" },
  totals: { alignSelf: "flex-end", width: 255, marginTop: 4, marginBottom: 12 },
  totRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 4.5, paddingHorizontal: 7,
    borderBottomWidth: 0.75, borderBottomColor: C.lineSoft },
  grand: { flexDirection: "row", justifyContent: "space-between", paddingTop: 7, paddingHorizontal: 7,
    borderTopWidth: 1.5, borderTopColor: C.navy, fontSize: 11.3, fontWeight: 700 },
  hsnTh: { flexDirection: "row", backgroundColor: C.cream, color: C.muted, fontSize: 7.1, fontWeight: 600, letterSpacing: 0.4 },
  hsnCell: { paddingVertical: 4, paddingHorizontal: 7, borderWidth: 0.5, borderColor: C.line, fontSize: 8.6 },
  words: { backgroundColor: C.cream, borderWidth: 0.75, borderColor: C.line, borderRadius: 6,
    paddingVertical: 7, paddingHorizontal: 10, marginBottom: 12 },
  bottom: { marginTop: "auto" },
  foot: { flexDirection: "row", gap: 10 },
  bank: { flex: 1.2, borderWidth: 0.75, borderColor: C.line, borderRadius: 6, paddingVertical: 9, paddingHorizontal: 10,
    lineHeight: 1.6, fontSize: 9 },
  sign: { flex: 1, alignItems: "flex-end", justifyContent: "flex-end" },
  sigLine: { borderBottomWidth: 0.75, borderBottomColor: C.ink, width: 165, marginTop: 33, marginBottom: 4 },
  against: { backgroundColor: C.redSoft, borderWidth: 0.75, borderColor: "#EFC7C1", borderRadius: 6,
    paddingVertical: 6, paddingHorizontal: 10, marginBottom: 10, color: C.red, fontSize: 8.6 },
  legal: { marginTop: 13, borderTopWidth: 0.75, borderTopColor: C.line, paddingTop: 7, fontSize: 7.9, color: C.muted, lineHeight: 1.6 },
});

// line table column widths: #, description, SAC, then the money columns
const W = { n: 22, sac: 52, money: 62, rate: 38 };

function Logo() {
  return (
    <View style={s.brand}>
      <Svg viewBox={MARK.viewBox} style={{ width: 78, height: 30 }}>
        <Path d={MARK.d} fill={MARK.fill} />
      </Svg>
      <View>
        <Svg viewBox={WORDMARK.viewBox} style={{ width: 142, height: 30 }}>
          {WORDMARK.paths.map((p) => (
            <Path key={p.transform} d={p.d} transform={p.transform} fill={WORDMARK.fill} />
          ))}
        </Svg>
        <Text style={s.contact}>{CONTACT}</Text>
      </View>
    </View>
  );
}

function Party({ title, lines }: { title: string; lines: string[] }) {
  const [name, ...rest] = lines;
  return (
    <View style={s.party}>
      <Text style={s.h4}>{title}</Text>
      <Text style={{ fontSize: 9.4, lineHeight: 1.55 }}>
        <Text style={s.partyName}>{name}</Text>
        {rest.map((l, i) => (
          <Text key={i} style={l.startsWith("Booking ref") ? { color: C.muted } : undefined}>{"\n" + l}</Text>
        ))}
      </Text>
    </View>
  );
}

export function InvoicePdf({ m }: { m: PdfModel }) {
  const moneyW = (i: number) => (i === 1 ? W.rate : W.money); // cells: taxable, rate, tax…
  return (
    <Document title={`${m.invoiceNo} — ${m.credit ? "Credit Note" : "Tax Invoice"}`} author="TRIPTONIQ PRIVATE LIMITED">
      <Page size="A4" style={s.page}>
        <View style={[s.head, m.credit ? { borderBottomColor: C.red } : {}]}>
          <Logo />
          <View style={s.doctype}>
            <Text style={[s.doctypeB, m.credit ? { color: C.red } : {}]}>
              {m.credit ? "CREDIT NOTE" : "TAX INVOICE"}
            </Text>
            <Text style={s.doctypeS}>
              {m.credit ? "Sec 34, CGST Act · Original for recipient" : "Original for recipient"}
            </Text>
          </View>
        </View>

        <View style={s.meta}>
          {m.meta.map((c, i) => (
            <View key={c.label} style={[s.metaCell, i === m.meta.length - 1 ? { borderRightWidth: 0 } : {}]}>
              <Text style={s.label}>{c.label}</Text>
              <Text style={s.bold}>{c.value}</Text>
            </View>
          ))}
        </View>

        {m.credit && (
          <View style={s.against} wrap={false}>
            <Text>
              {m.credit.against}
              {"\n"}
              <Text style={s.bold}>Reason: </Text>
              {m.credit.reason}
            </Text>
          </View>
        )}

        <View style={s.parties}>
          <Party title="SUPPLIER" lines={m.supplier} />
          <Party title="BILL TO / RECIPIENT" lines={m.recipient} />
        </View>

        <View style={s.th}>
          <Text style={[s.cell, { width: W.n }]}>#</Text>
          <Text style={[s.cell, { flex: 1 }]}>DESCRIPTION</Text>
          <Text style={[s.cell, { width: W.sac }]}>HSN/SAC</Text>
          {m.taxHeads.map((h, i) => (
            <Text key={h} style={[s.cell, s.num, { width: moneyW(i) }]}>{h}</Text>
          ))}
        </View>
        {m.lines.map((l) => (
          <View key={l.n} style={s.tr} wrap={false}>
            <Text style={[s.cell, { width: W.n }]}>{l.n}</Text>
            <Text style={[s.cell, s.bold, { flex: 1 }]}>{l.description}</Text>
            <Text style={[s.cell, { width: W.sac }]}>{l.sac}</Text>
            {l.cells.map((c, i) => (
              <Text key={i} style={[s.cell, s.num, { width: moneyW(i) }]}>{c}</Text>
            ))}
          </View>
        ))}

        <View style={s.totals} wrap={false}>
          {m.totals.map((t) => (
            <View key={t.label} style={s.totRow}>
              <Text>{t.label}</Text>
              <Text style={t.muted ? { color: C.muted } : undefined}>{t.value}</Text>
            </View>
          ))}
          <View style={s.grand}>
            <Text>{m.credit ? "Total credit" : "Grand total"}</Text>
            <Text>{m.grandTotal}</Text>
          </View>
        </View>

        <View style={{ marginBottom: 12 }} wrap={false}>
          <Text style={s.label}>HSN/SAC summary</Text>
          <View style={s.hsnTh}>
            {m.hsn.heads.map((h, i) => (
              <Text key={h} style={[s.hsnCell, { flex: i === 0 ? 1.2 : 1 }, i > 0 ? s.num : {}]}>{h}</Text>
            ))}
          </View>
          {m.hsn.rows.map((r, ri) => (
            <View key={ri} style={{ flexDirection: "row" }}>
              {r.map((c, i) => (
                <Text
                  key={i}
                  style={[s.hsnCell, { flex: i === 0 ? 1.2 : 1 }, i > 0 ? s.num : {},
                    ri === m.hsn.rows.length - 1 ? s.bold : {}]}
                >
                  {c}
                </Text>
              ))}
            </View>
          ))}
        </View>

        <View style={s.words} wrap={false}>
          <Text style={s.label}>Amount in words</Text>
          <Text style={s.bold}>{m.words}</Text>
        </View>

        <View style={s.bottom} wrap={false}>
        <View style={s.foot}>
          {/* nothing is paid against a credit note */}
          {m.credit ? (
            <View style={{ flex: 1.2 }} />
          ) : (
            <View style={s.bank}>
              <Text style={s.h4}>BANK DETAILS</Text>
              <Text>
                <Text style={s.bold}>{BANK[0]}</Text>
                {"\n" + [...BANK.slice(1), bankAccount()].join("\n")}
              </Text>
            </View>
          )}
          <View style={s.sign}>
            <Text style={s.h4}>FOR TRIPTONIQ PRIVATE LIMITED</Text>
            <View style={s.sigLine} />
            <Text style={{ fontSize: 8.6 }}>Authorised Signatory</Text>
          </View>
        </View>

        <View style={s.legal}>
          {m.notes.map((n, i) => <Text key={i}>{n}</Text>)}
        </View>
        </View>
      </Page>
    </Document>
  );
}
