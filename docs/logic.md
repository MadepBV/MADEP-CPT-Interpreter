# CPT Interpretation App — Logic Documentation

*Last updated: 2026-04-18. This document reflects the exact logic implemented in the SvelteKit CPT interpreter (`src/lib/components/cpt/*` UI plus `src/lib/cpt-app/legacy-controller.js`) and documents planned extensions. Sections marked [IMPLEMENTED] match the current code verbatim. Sections marked [PLANNED] are documented for upcoming implementation.*

---

## Stage 1 — CPT File Loading

### 1.1 Supported file structures and column mapping

GEF files map physical quantities to column positions via `#COLUMNINFO` header lines:

```
#COLUMNINFO= colIndex, unit, description, quantityID
```

The app reads the **4th token (quantityID)** and maps it to a 0-based column index (`colIndex - 1`). Column order is never assumed. Quantity IDs used:

| Quantity ID | Physical quantity | Unit in file |
|-------------|------------------|--------------|
| 1 | Penetration length (depth) | m |
| 2 | qc (cone resistance) | MPa |
| 3 | fs (sleeve friction) | MPa |
| 4 | Rf (friction ratio) | % |
| 6 | u2 (pore pressure) | MPa |
| 11 | Corrected depth | m |

When both quantity ID 11 and ID 1 are present, **ID 11 (corrected depth) takes priority**.

Excel `.xls` / `.xlsx` files are read from a `Data` sheet and, when present, a `Header` sheet. The Data sheet may contain depth, qc, fs, and Rf columns. The Header sheet can provide project/test/location/date metadata, water level (`Waterniveau`), surface level (`Grondniveau`), coordinates, and net area ratio (`Alpha Factor`).

CSV files are accepted as a reduced-input route. They must contain headers named `depth` and `qc`; optional headers are `fs` and `rf`. Comma, semicolon, and tab delimiters are detected automatically. If decimal commas are used, prefer semicolon-delimited CSV.

### 1.2 Unit detection and conversion

- **depth**: expected in metres below surface.
- **qc**: unit is read from `#COLUMNINFO` for quantity ID 2 or from the Excel/CSV column header. `MPa` is used directly, `kPa` is divided by 1000, `Pa` by 1 000 000. If the unit string is missing or unclear, values above 100 are treated as kPa, otherwise MPa.
- **fs**: unit is read from `#COLUMNINFO` for quantity ID 3 or from the Excel/CSV column header. `MPa` is used directly, `kPa` is divided by 1000, `Pa` by 1 000 000. If the unit string is missing or unclear, values above 1000 are treated as Pa, values above 10 as kPa, otherwise MPa.
- **Rf**: used directly from column (declared as %). If Rf is absent, negative, or `>= 50`, computed as `|fs| / qc * 100`, clamped to [0, 20]
- **u2**: used as-is (expected MPa in the GEF file)

### 1.3 Row filtering

Rows are discarded if:
- `z < 0` (negative depth)
- `qc < 0.02 MPa` (cone not yet engaged)
- All-zero row (terminal row sometimes appended by logging software)

### 1.4 Water table

Source priority:
1. `#MEASUREMENTVAR= 14, value, m, WaterLevel` — `wt = |value|` (sign convention: negative = below surface, so absolute value taken)
2. Excel Header `Waterniveau` — `wt = |value|`
3. If absent — application default, reviewable in Stage 1

The engineer can override at any time via slider or numeric input. Display shows both depth-below-surface (m) and elevation (m TAW) when a surface elevation is set.

### 1.5 Surface elevation

Source priority:
1. `#ZID= datum, value, precision` — `elev = value` (m TAW)
2. Excel Header `Grondniveau`
3. Manual entry in the UI

When set: `TAW = elev - z` for all depth values.

### 1.6 Other header fields parsed

| Header | Used for |
|--------|----------|
| `#PROJECTID` | Metadata display |
| `#TESTID` | Metadata display |
| `#STARTDATE` | Metadata display |
| `#FILEOWNER` | Metadata display |
| `#MEASUREMENTTEXT` with "Lokatie" or "Location" | Location metadata |
| `#MEASUREMENTVAR= 3` | Net area ratio a (default 0.8) |

---

## Stage 2 — Classification

Classification is applied **per depth step** (every reading). Five methods are available. The
Robertson (2016) route is the default for new CPTs and is documented separately in `docs/classification/robertson-2016.md`.

### 2.1 Robertson (1990) — SBT / Ic [IMPLEMENTED]

The implementation uses the Robertson-style normalised chart with a fixed preliminary stress estimate because layer-specific unit weights are not yet known at Stage 2.

**Stress calculation**:

```
sigma_v0  = 17 * z                         [kPa] above WT
sigma_v0  = 17 * z_wt + 18 * (z-z_wt)      [kPa] below WT
u         = 9.81 * max(0, z - z_wt)        [kPa]
sigma_v0' = max(sigma_v0 - u, 1)           [kPa]
```

**Cone resistance used**:

```
qt = qc + u2 * (1 - a)     [MPa]  if u2 is available
qt = qc                    [MPa]  otherwise
```

where `a` is the net area ratio from `#MEASUREMENTVAR = 3` (default `0.8`).

**Normalised parameters**:

```
dQ  = qt - sigma_v0 / 1000                  [MPa]
Qt  = max(0.1, dQ / (sigma_v0' / 1000))     [-]
Fr  = clamp(|fs_eff / dQ| * 100, 0.1, 10)   [%]
```

where `fs_eff = fs` if measured, else `fs_eff = qt * (Rf / 100)`.

If `dQ < 0.01` or `sigma_v0' < 1`, the row defaults to `Clay` with `Ic = 2.80`.

**Soil Behaviour Type Index**:

```
Ic = sqrt((3.47 - log10(Qt))^2 + (log10(Fr) + 1.22)^2)
```

**Classification used by the app**:

| Condition | Assigned type |
|-----------|---------------|
| `Qt > 200` and `Fr < 0.5` | Gravel |
| `Ic > 3.60` | Peat / organic |
| `Ic > 2.95` | Clay |
| `Ic > 2.60` | Sandy clay |
| `Ic > 2.05` | Silty sand |
| otherwise | Sand |

This matches the standard Robertson Ic bands more closely than the earlier draft. The app does **not** infer “sensitive fine-grained soil” separately from Ic alone.

---

### 2.2a CUR 3 layers (PLAXIS chart) [IMPLEMENTED]

Nested-zone decision tree on raw `qc` (MPa) and `Rf` (%). No stress
normalisation. The zones are checked from the smallest/specific region
to the broadest envelope; the final peat zone is the complement of the
three zones above.

| # | Condition | Type | Subtype |
|---|-----------|------|---------|
| 1 | `Rf < 1.5%` and `qc >= 1.5 MPa` | Sand | CUR3 sand |
| 2 | `Rf < 2.5%` and `qc >= 0.5 MPa` | Sandy clay | CUR3 silt |
| 3 | `Rf <= 5.0%` and `qc >= 0.2 MPa` | Clay | CUR3 clay |
| 4 | fallback | Peat / organic | — |

**Inputs**

- `qc` — cone resistance [MPa]
- `Rf` — friction ratio [%]; defaults to `3.0` when absent

**Mapping note.** The published CUR 3 chart names the intermediate
field "Silt". The app carries this as `Sandy clay / CUR3 silt` to
keep downstream parameter-assignment (Stage 3) working against a
single app-type vocabulary.

**Source:** PLAXIS Reference Manual, "CUR 3 layers method" chart.

### 2.2b NEN 6740 (stress-corrected chart) [IMPLEMENTED]

Nearest-score classifier against 14 digitised reference areas from
the NEN 6740 chart as reproduced in the Deltares D-SHEET Piling
manual.

**Step 1 — stress-correct qc**

```
qcNen = qc * (100 / sigma_v0')^0.67        [MPa]
```

where `sigma_v0'` is in kPa, floored at `1 kPa`; `qcNen` is floored at `0.01 MPa`.

**Step 2 — chart score**

```
score = log10(qcNen) - 0.34 * Rf
```

`Rf` is in % and defaults to `3.0` when absent.

**Step 3 — match**

Pick the reference area with the smallest `|score - area.score|`. On
ties the lower-indexed area wins, preserving the chart ordering from
gravel toward peat.

**Output**

- `type`, `subtype`, `gamma`, `gamma_sat`, `phi'`, `c'`, `cu`
- the selected `qcNen` is stored in the `Qt` display field

**Reference set.** Fourteen fixed material points spanning Gravel to
Peat. See `src/lib/cpt-app/nen6740.js` (`NEN6740_MATERIALS`)
for the exact subtype catalogue and parameter values.

**Provenance of the chart constants.**

- The stress exponent `0.67` is **not** prescribed algebraically by NEN
  6740 itself, but it **is** documented by the Deltares D-SHEET Piling
  User Manual (`v24.1`, §34.2.2) for the "NEN (Stress Dependent)" CPT
  interpretation route.
- The Rf coefficient magnitude `0.34` is **not** a published NEN or
  Deltares coefficient. It is an app-side chart-fit constant obtained
  from the regression magnitude of `log10(qcNen)` on `Rf` through the 14
  stored reference centres used by the deterministic nearest-score
  implementation.

**Calibration note.** Regression through the 14 stored centres gives
`|k_fit| ≈ 0.34` with `R² ≈ 0.98`, so the app now uses
`score = log10(qcNen) - 0.34 * Rf`. The earlier `k = 0.18`
under-weighted `Rf` and made the boundary between *loam, slightly sandy, weak* (area 5) and
*clay, very sandy, stiff* (area 6) nearly degenerate. Areas 5 and 6
remain the weakest neighbouring pair even after recalibration, so ties
and near-ties are still resolved deterministically by the stored
`order` of `NEN6740_MATERIALS`, which favours the lower-indexed area.

**Validation.** The repo includes a dedicated self-consistency check:

```
npm run verify:nen6740
```

That script:

- recomputes the regression slope through the 14 stored centres and
  checks its magnitude remains in sync with the configured `0.34`;
- re-projects every stored `(qcNen, Rf)` centre through the classifier
  at several representative `sigma_v0'` values and verifies that each
  centre still classifies back to itself.

This makes the chart-fit implementation explicit and guards against
future drift between the stored centres and the score formula.

---

### 2.3 Eurocode / NEN — Tabel 3 (Karakteristieke grondparameters) [IMPLEMENTED]

Uses raw `qc` (MPa) and `Rf` (%) and returns type, subtype, `gamma_k boven F.O.`, `gamma_k onder F.O.`, `phi'k`, `c'k`, `cu,k` directly from the table rows.

The implementation now follows the **table itself**. Because the table contains overlapping envelopes, rows are checked in **table order**:

```
1. grind
2. zand
3. leem
4. klei
5. veen
```

Within each soil family, subrows are checked top-to-bottom. Boundary handling follows the notation in the table:

- `qc` lower bounds are inclusive, upper bounds exclusive
- `Rf < 1` and `Rf > 6` are strict
- `Rf 1–2`, `2–4`, `2–5`, `3–6` are inclusive at both ends

#### Veen

Condition: `Rf > 6`

Sub-classification within veen by qc:

| qc | Subtype | gamma | gamma_sat | phi' | c' | cu |
|----|---------|-------|-----------|------|----|----|
| < 0.5 | veen, weinig vast | 10 | 10 | 15 | 2 | 10 |
| 0.5 to < 1.0 | veen, matig vast | 12 | 12 | 15 | 5 | 20 |
| >= 1.0 | veen, vast | 14 | 14 | 15 | 10 | 40 |

#### Klei

Condition: `3 <= Rf <= 6`

| qc | Subtype | gamma | gamma_sat | phi' | c' | cu |
|----|---------|-------|-----------|------|----|----|
| < 1.0 | klei, weinig vast | 16 | 16 | 20 | 2 | 20 |
| 1.0 to < 2.0 | klei, matig vast | 17 | 17 | 20 | 4 | 50 |
| 2.0 to < 4.0 | klei, vrij vast | 18 | 18 | 20 | 8 | 100 |
| >= 4.0 | klei, vast | 19 | 19 | 20 | 15 | 200 |

#### Klei zandhoudend

Condition: `2 <= Rf <= 5`

Same cu/c' scale as klei pure but phi' = 22 throughout.

| qc | Subtype | gamma | gamma_sat | phi' | c' | cu |
|----|---------|-------|-----------|------|----|----|
| < 1.0 | klei (zh), weinig vast | 16 | 16 | 22 | 2 | 20 |
| 1.0 to < 2.0 | klei (zh), matig vast | 17 | 17 | 22 | 4 | 50 |
| 2.0 to < 4.0 | klei (zh), vrij vast | 18 | 18 | 22 | 8 | 100 |
| >= 4.0 | klei (zh), vast | 19 | 19 | 22 | 15 | 200 |

#### Leem

Condition: `2 <= Rf <= 4`

| qc | Subtype | gamma | gamma_sat | phi' | c' | cu |
|----|---------|-------|-----------|------|----|----|
| < 1.0 | leem, weinig vast | 17 | 17 | 22 | 0 | 10 |
| 1.0 to < 2.0 | leem, matig vast | 18 | 18 | 22 | 2 | 25 |
| 2.0 to < 4.0 | leem, vrij vast | 19 | 19 | 22 | 4 | 50 |
| >= 4.0 | leem, vast | 20 | 20 | 22 | 8 | 100 |

#### Zandhoudende leem

Condition: `1 <= Rf <= 3`

Same as leem pure but phi' = 25.

| qc | Subtype | gamma | gamma_sat | phi' | c' | cu |
|----|---------|-------|-----------|------|----|----|
| < 1.0 | leem (zh), weinig vast | 17 | 17 | 25 | 0 | 10 |
| 1.0 to < 2.0 | leem (zh), matig vast | 18 | 18 | 25 | 2 | 25 |
| 2.0 to < 4.0 | leem (zh), vrij vast | 19 | 19 | 25 | 4 | 50 |
| >= 4.0 | leem (zh), vast | 20 | 20 | 25 | 8 | 100 |

#### Grind

Condition: `Rf < 1`

| qc | Subtype | gamma | gamma_sat | phi' | c' | cu |
|----|---------|-------|-----------|------|----|----|
| 10 to < 20 | grind, matig | 18 | 20 | 35 | 0 | 0 |
| >= 20 | grind, dicht | 19 | 21 | 40 | 0 | 0 |

#### Grind, leem- of kleihoudend

Condition: `1 <= Rf <= 2`

| qc | Subtype | gamma | gamma_sat | phi' | c' | cu |
|----|---------|-------|-----------|------|----|----|
| 10 to < 20 | grind (kh), matig | 19 | 21 | 32 | 0 | 0 |
| >= 20 | grind (kh), dicht | 20 | 22 | 37 | 0 | 0 |

#### Zand

Condition: `Rf < 1`

| qc | Subtype | gamma | gamma_sat | phi' | c' | cu |
|----|---------|-------|-----------|------|----|----|
| 2 to < 4 | zand, los | 16 | 18 | 27 | 0 | 0 |
| 4 to < 10 | zand, matig | 17 | 19 | 30 | 0 | 0 |
| 10 to < 15 | zand, dicht | 18 | 20 | 32 | 0 | 0 |
| >= 15 | zand, zeer dicht | 18 | 20 | 35 | 0 | 0 |

#### Leem- of kleihoudend zand

Condition: `1 <= Rf <= 2`

| qc | Subtype | gamma | gamma_sat | phi' | c' | cu |
|----|---------|-------|-----------|------|----|----|
| 2 to < 4 | zand (kh), los | 16 | 18 | 25 | 0 | 0 |
| 4 to < 10 | zand (kh), matig | 17 | 19 | 27 | 0 | 0 |
| 10 to < 15 | zand (kh), dicht | 18 | 20 | 30 | 0 | 0 |
| >= 15 | zand (kh), z.dicht | 18 | 20 | 32 | 0 | 0 |

#### Outside-table fallback

If a reading falls outside all table rows, the app keeps a deterministic fallback so the workflow can continue, but that fallback is **not** part of Eurocode Table 3.

### 2.4 Conceptual separation: classification vs. parameter assignment [IMPLEMENTED]

**Stage 2 = boundary logic only.** The classification method (Robertson / CUR 3 / Eurocode Table 3) determines which soil type each CPT reading belongs to, and therefore where layer boundaries fall. This is about soil behaviour in the CPT sense.

**Stage 3 = parameter assignment, independent of Stage 2.** Once layers exist, the engineer assigns geotechnical parameters (γ, φ', c', cu) via a parameter method. The default is the **NEN Tabel 3 / EC7 subtype catalogue**. This is independent of which classification method was used. A Robertson-classified "Sandy clay" layer can perfectly well be assigned "Zandhoudende leem — matig vast" parameters from Tabel 3.

**The dropdown in Stage 3** presents the full Eurocode / NEN Table 3 catalogue, organised into groups with a compatibility filter:
- **Compatible entries** (expected for the CPT type): shown at the top, fully enabled
- **Adjacent entries** (transition zone, plausible): shown after a divider, enabled, marked ⚠
- **Incompatible entries** (unrelated soil family): shown disabled, for reference only

Selecting a subtype auto-fills γ, γ_sat, φ', c', cu from Tabel 3 for any parameter not already manually overridden. Manual number inputs always take priority.

**Warning panel** below the table flags:
- Red warning (bad): selected subtype is in a completely unrelated soil family — engineer should check the CPT classification
- Amber note (adj): selected subtype is in an adjacent/transition family — acceptable if confirmed by boring or lab

**Critical distinction — leem vs. zand:**
- "Zandhoudende leem" = LEEM dominant with sand admixture → grp: leem, φ'=25°, cu=10-100 kPa
- "Leemhoudend zand" = ZAND dominant with silt admixture → grp: zand, φ'=25-32°, cu=0

These are fundamentally different. The catalogue has both, in their correct groups. The CPT type "Sandy clay" (intermediate, Rf 1–3%) is compatible with both, but the engineer must judge which applies based on boring descriptions or lab tests.

---

## Stage 3 — Layer Detection and Parameter Assignment

### 3.1 Layer boundary detection

**Step 1 — Group consecutive same-type rows:**
Scan all classified rows in depth order. A new segment begins when soil type changes.

**Step 2 — Iterative thin-layer merging:**
Engineer sets `t_min` (default `0.50 m`, range `0.05` to `2.0 m` via slider). Algorithm:

```
repeat until no changes:
  for each segment in depth order:
    thickness = z_last - z_first
    if thickness < t_min AND segment is not the first:
      merge segment rows into the segment above
      mark changed = true
```

Thin layers always merge **upward** into their predecessor. The first segment can never be merged regardless of thickness.

**Layer top and bottom:**
- First layer: top = 0.00 m
- All others: top = z_first_row - 0.02 m (fixed 0.02 m offset used by the app)
- Bottom: z_last_row of the segment

### 3.2 Per-layer statistics

From all rows with `qc > 0.02 MPa` within the merged segment:

```
avgQc  = mean of all qc values         [MPa]
avgFs  = mean of fs where fs != null   [MPa]
avgRf  = mean of Rf where Rf != null   [%]
```

Subtype: most frequently occurring subtype string in the segment (mode).

### 3.3 Default geotechnical parameters

**Robertson / CUR 3 methods** use the DEF table (generic values):

| Type | gamma | gamma_sat | phi' | c' | cu |
|------|-------|-----------|------|----|----|
| Peat / organic | 11 | 12 | 17 | 0 | 10 |
| Soft clay | 15 | 16 | 20 | 2 | 25 |
| Clay | 17 | 18 | 24 | 5 | 50 |
| Sandy clay | 18 | 19 | 28 | 2 | 0 |
| Silty sand | 19 | 20 | 31 | 0 | 0 |
| Sand | 19 | 20 | 34 | 0 | 0 |
| Gravel | 20 | 21 | 38 | 0 | 0 |

**Eurocode Table 3 method** averages the per-row table values across all rows in the merged segment:

```
gamma     = mean(row.gamma),     rounded
gamma_sat = mean(row.gamma_sat), rounded
phi'      = mean(row.phi'),      rounded to integer
c'        = mean(row.c'),        rounded to integer
cu        = mean(row.cu),        rounded to integer
```

All parameters are editable in Stage 3. Overrides tracked per field in `layer.ovr{}`.

### 3.4 PLAXIS simulated CPT export [IMPLEMENTED]

Stage 3 includes a dedicated PLAXIS export that converts the active interpreted layer model back into a measurement-style CPT text file. The purpose is to create a synthetic CPT that is a **1:1 representation of the final interpreted layering**, not to preserve the original pointwise variability.

The export reuses the original CPT sampling depths and the available CPT coordinates (`X`, `Y`, `Z`). For each original CPT reading depth `z_j`, the app finds the active final layer and writes that layer's representative values as a synthetic CPT row. The result is therefore piecewise constant within each interpreted layer, while preserving the original measurement spacing.

```
qc_export(z_j) = max(0, avgQc(layer(z_j)))                        [MPa]
fs_export(z_j) = max(0, avgFs(layer(z_j)))                        [MPa]
fs_export(z_j) = max(0, avgQc(layer(z_j)) * avgRf(layer(z_j))/100) [MPa], fallback if avgFs missing
```

The exported text format is:

```
X[m] <x coordinate>
Y[m] <y coordinate>
Z[m] <surface elevation>
D[m] Q[MPa] F[MPa] x
<depth> <qc> <fs> 0
...
```

Implementation notes:
- One exported row is written for every original CPT depth row in `S.data`.
- `qc` comes from the final layer average `avgQc`.
- `fs` comes from `avgFs` if available, otherwise from reconstructed `avgQc * avgRf / 100`.
- The last column is currently written as `0`; the export is intended as a PLAXIS-compatible measurement-style CPT with depth, cone resistance, and sleeve friction.
- The downloaded filename is `CPT_<id>_plaxis_simulated.txt`.

---

## Stage 4 — Model Parameters

Stage 4 derives Hardening Soil (HS) and Mohr-Coulomb (MC) parameters per layer from the Stage 3 layer model. The
chain is the CPT → HS stiffness standard for normally consolidated soil (OCR = 1); it is a first estimate from
correlations, not a replacement for laboratory or in-situ stiffness testing. The pure functions live in
`src/lib/cpt-app/model-params/hs-stiffness.js` (used by `model-params/hs-params.js` with the explicit ctx of
`cptModelCtx`); `npm run verify:hs` checks the worked examples V1–V13 of the standard to 1 kPa.

Sources (edition as used):
- SB 260 v3.0 (July 2025), hoofdstuk 31, §31-6.4.10.1, tabel 31-6-5: Es = C·σ'v = α·qc.
- PLAXIS 3D Material Models Manual 2024.1: Eoed,ref as tangent stiffness at σ'1 = pref, eq. [152] (p. 75–76);
  Eur,ref = 3·E50,ref as default setting (p. 69, method B); νur = 0.2, K0nc = 1 − sin φ' (p. 77); Rf = 0.9 (p. 74);
  Eoed ≈ E50 as default setting (p. 7); σ'3 the minor principal stress (p. 68); HS not suitable for
  Eoed,ref/E50,ref < 0.5 (p. 110).
- NBN EN 1997-1 §9.5.2(3) eq. (9.1): K0 = (1 − sin φ')·√OCR for an overconsolidated layer.
- BGGG TA20 (6 March 2018), p. 92: m, E50/Eoed and Eur/Eoed per soil: sand 0.5, 1, 3; silts of low plasticity
  0.65, 1.5, 6; clay of low plasticity 0.7, 1.5, 6; highly plastic silts and clays 0.8, 2, 10; peat and organic clay
  0.9, 2, 10.
- BGGG TA02 Zettingsberekeningen (9 June 2011), p. 83: sand E50 = Eoed, Eur = 3·E50; clay E50 = 2·Eoed, Eur = 5·E50.
- BGGG TA16 Beschoeiingen (30 April 2015), p. 75: soft soil (OCR = 1) Eoed/E50/Eur = 1/2/8 to 1/2/16; clay m = 1.
- NA EC 7 richtlijnen beschoeiingen (March 2022): Tabel 3 (strength, unit weights); informative bijlage 4, Tabel 13
  (E for a linear elastic, perfectly plastic model).

### 4.1 Effective stress at layer midpoint [IMPLEMENTED]

σv0 is the sum of the unit weights of every overlying layer (γ above, γ_sat below the water table); the layer
itself contributes from its top to z_mid. Each layer reaches up to the base of the layer above it; the first layer
reaches up to the surface.

```
z_mid    = (top + bot) / 2
sigma_v0 = Σ γ_i · h_i         over the layers above z_mid (γ = l.g above, γ_sat = l.gs below the WT)
u        = 9.81 · max(0, z_mid - wt)
sigma_v0'= max(sigma_v0 - u, 1)                [kPa]
```

**Example (V8):** zand, los 0–3 m (γ 16 / 18) over klei, weinig vast 3–7 m (γ 16 / 16), WT 1.0 m, z_mid = 5.0 m:
σv0 = 16·1.0 + 18·2.0 + 16·2.0 = 84.00 kPa; u = 39.24 kPa; σ'v0 = 44.76 kPa. With the clay weights up to the
surface σ'v0 would be 40.76 kPa.

Free water above the surface (water table above ground level) adds γw·|wt| to σv0. The same layered stress is used
per CPT reading in Stage 5. The Stage 4 card shows σv0 − u = σ'v0. Stage 2 classification keeps its own preliminary
stress (`stressAt`, one weight to the surface).

**Note on Robertson (Stage 2):** the Robertson classification uses fixed preliminary unit weights `γ_unsat = 17 kN/m³`
and `γ_sat = 18 kN/m³`. Stage 4 always uses the Stage 3 layer values, including overrides.

### 4.2 Oedometer modulus from qc — SB 260 v3.0 [IMPLEMENTED]

SB 260 v3.0 §31-6.4.10.1: "C is benaderend verbonden met de oedometermodulus Es via de formule Es = C·σ'v. Er geldt
bovendien dat Es = α·qc". In HS, Eoed,i = Es at σ'v0.

```
Eoed,i = Es(avg qc) · 1000    [kPa]      Es in MPa from the formula of the family; α = Es/qc for display
```

Family from the selected Tabel 3 subtype (else from the CPT type; Sand/Silty sand with Rf 1–2 % → transition):

| Family | Tabel 3 rows | qc (MPa) | Es |
|---|---|---:|---|
| Granular | `zand`, `grind`, `grind (kh)` | ≤ 10 / 10–50 / > 50 | 4·qc / 2·qc + 20 / 120 MPa |
| Cohesive, CPT only | `klei`, `leem` | < 0.7 / 0.7–2 / ≥ 2 | smaller α of the rows CL and ML: 4 / 3 / 1.5 |
| Cohesive, plastic (MH/CH) | `klei`, `leem` with the layer option | < 2 / ≥ 2 | α = 3 / 2 |
| Peat | `veen` | any | α = 1.5 (water content unknown) |
| Transition, confirmed | `zand (lh)`, `leem (zh)`, `klei (zh)` with the layer option | < 2.5 / 2.5–5 / ≥ 5 | α = 2 / 4·qc − 5 / α = 3 |
| Transition, not confirmed | same rows, option off (default) | any | smaller of the transition value and the base-soil value (zand → granular; klei, leem → CL/ML) |

- "Met enkel sonderingen" SB 260 takes the row "klei, weinig plastisch" or "leem, weinig plastisch": the smaller α
  of both rows.
- The layer option **plastic (MH/CH)** (off) is for Atterberg limits with wL ≥ 50 %, or published limits of the
  formation. It also sets stiffness class 6 (§4.3).
- The layer option **transition soil confirmed** (off) is for the confirmation SB 260 asks for (boring, laboratory
  tests or the geotechnical/geological map). Without it the smaller value never lies on the favourable side.
- The lower qc bound belongs to the class. Above 5 MPa the printed "qc > 2,5 MPa: α = 3" is read as qc ≥ 5 MPa; both
  formulas give 15 MPa at 5 MPa.
- Method A (fixed α per CPT type: 1.5 / 3 / 5 / 8 / 10 / 13 / 15) remains selectable. These values are not part of
  SB 260 tabel 31-6-5. An engineer α per layer overrides both methods and can be reset.

### 4.3 Hardening Soil reference stiffnesses [IMPLEMENTED]

Only Eoed is converted with the stress (σ'v0); E50,ref and Eur,ref follow as multiples of Eoed,ref.

```
a        = c' · cot φ'
Eoed,ref = Eoed,i · ((p_ref + a) / (sigma_v0' + a))^m          PLAXIS MM 2024.1, eq. [152]; ratio floored at 0.05
E50,ref  = r · Eoed,ref
Eur,ref  = k · E50,ref                                         k from the rounded E50,ref
nu_ur = 0.2;  K0,nc = 1 - sin φ' (unrounded);  Rf = 0.9;  p_ref = 100 kPa
```

**m, r and k per stiffness class** (class from the Tabel 3 subtype; without one, from the CPT type):

| Class | Rows; CPT type | m | r = E50,ref/Eoed,ref | k = Eur,ref/E50,ref | Eur,ref/Eoed,ref | Source |
|---|---|---|---|---|---|---|
| 1–2 | zand, grind, grind (kh), zand (lh); Sand, Gravel, Silty sand | 0.50 | 1.0 | 3 | 3 | TA20 p. 92 "Sand"; TA02 p. 83 |
| 3 | leem, leem (zh); Sandy clay | 0.65 | 1.5 | 4 | 6 | TA20 p. 92 "Silts of low plasticity" |
| 4–5 | klei (zh); klei, matig vast / vrij vast / vast; Clay | 0.70 | 1.5 | 4 | 6 | TA20 p. 92 "Clay of low plasticity" |
| 6 | klei or leem (and Clay, Soft clay, Sandy clay) with the option plastic (MH/CH) | 0.80 | 2.0 | 5 | 10 | TA20 p. 92 "Highly plastic silts and clays"; TA02 p. 83 |
| 7 | klei, weinig vast; Soft clay | 1.0 | 2.0 | 5 | 10 | TA16 p. 75 "Slappe grondsoorten (OCR = 1): 1/2/8 tot 1/2/16", klei m = 1; TA02 p. 83 |
| 8 | veen; Peat / organic | 0.90 | 2.0 | 5 | 10 | TA20 p. 92 "Peat and organic clay" |

- The option **plastic (MH/CH)** acts on every klei and leem layer, and on Clay, Soft clay and Sandy clay without a
  Tabel 3 subtype; not on klei (zh), leem (zh) or veen. It sets class 6 whatever the α source, and with SB 260 α also
  the row MH/CH (§4.2).
- **Method B** (E50,ref = Eoed,ref and Eur,ref = 3·E50,ref, all soils) remains a Stage 4 option; PLAXIS MM 2024.1
  p. 7 and p. 69 give Eoed ≈ E50 and Eur = 3·E50 as the default setting. m, r and k can be overridden per layer, as
  α; each override can be reset.
- Rounding: Eoed,i, Eoed,ref, E50,ref and Eur,ref each to 1 kPa, half up (`Number.toFixed`), in that order
  (1.25 · 8 066 = 10 082.5 → 10 083). σ'v0, α, K0,nc and the stress factors stay unrounded.
- The set holds with the c' and φ' it was derived with; it is recomputed whenever c', φ', α, m, r or k change.

**Initial-stress values (display and checks only):**

```
K0       = K0,nc                                               (normally consolidated)
K0       = K0,nc · √OCR = (1 - sin φ') · √OCR                  (layer option overconsolidated; EN 1997-1 eq. (9.1))
sigma_3' = min(K0, 1) · sigma_v0'                              (minor principal stress, PLAXIS MM p. 68)
f3       = ((sigma_3' + a) / (p_ref + a))^m
E50,i    = E50,ref · f3;   Eur,i = Eur,ref · f3                (from the rounded reference values)
```

The UI labels this K0 "K0 (EN 1997-1 9.1)". Example (V6, klei (zh) vrij vast, qc 3.0 MPa, 6–10 m, WT 2.0 m,
confirmed transition soil): E50,i = 8 148 kPa normally consolidated; 9 061 / 9 801 / 10 500 kPa for OCR 1.5 / 2 / 3;
Eur,i = 32 592 kPa normally consolidated; 36 244 / 39 203 / 42 000 kPa for OCR 1.5 / 2 / 3.

The layer option **overconsolidated** (off) takes OCR (≥ 1) or POP (≥ 0 kPa); OCR = (σ'v0 + POP)/σ'v0 at
mid-layer. It changes K0 for the checks (EN 1997-1 eq. (9.1)), switches the Tabel 13 band and the Mohr-Coulomb E to
E OC where the row has one (§4.4), and adds OCR (only when > 1) or POP (only when > 0) to the HS export, where PLAXIS
derives its own K0; the reference values stay those of the normally consolidated chain.

**Checks and notes per layer:** Eoed,ref/E50,ref (shown; note below 0.5); E50,i and Eur,i next to the Tabel 13 band
(E NC, or E OC for an overconsolidated layer); notes for peat (HS not indicated for very compressible soil; Soft Soil
(Creep) is the indicated model), for an average qc within 10 % of an α
class boundary where Es jumps (both values shown), for rows with E OC in Tabel 13, and for layers without a Tabel 3
subtype or with the DEF parameter method and a subtype not chosen by hand (strength not from Table 3), or with qc
below Table 3.

**Worked example (V2, klei, matig vast, 2–6 m, WT 1.0 m, qc 1.2 MPa, γ 17, φ' 20°, c' 4 kPa):**
σ'v0 = 38.57 kPa; α = 3 → Eoed,i = 3 600 kPa; a = 10.990 kPa; m = 0.70 → Eoed,ref = 6 330 kPa; E50,ref = 9 495 kPa;
Eur,ref = 4 · 9 495 = 37 980 kPa; K0,nc = 0.658 → E50,i = 4 348 kPa, Eur,i = 17 392 kPa; Tabel 13 E NC 2–5 MPa;
MC E = 2 600 kPa, E' = 2 674 kPa. With the option plastic (class 6, V2p): α = 3, m = 0.80 → Eoed,ref = 6 862 kPa;
E50,ref = 13 724 kPa; Eur,ref = 68 620 kPa; E50,i = 5 621 kPa, Eur,i = 28 106 kPa.

### 4.4 Mohr-Coulomb [IMPLEMENTED]

Tabel 13 of the Richtlijnen gives E "enkel geldig voor gebruik in een lineair elastisch, perfect plastisch model".

```
E   = E NC of Tabel 13 at the layer qc                    [kPa]   source "Table 13, E NC"
      overconsolidated layer (OCR > 1 or POP > 0) whose row has an E OC band:
      E OC of Tabel 13, same interpolation                         source "Table 13, E OC"
      (an overconsolidated layer takes the E OC band of Tabel 13, Richtlijnen beschoeiingen 2022, bijlage 4)
      linear within the qc class of the row (qc,min → lower bound, qc,max → upper bound)
      open class: E_lower · qc / qc,min, capped at the upper bound
      average qc outside the class of the row: the nearest bound
      qc below Tabel 3 (grind < 10, zand < 2, leem/klei < 0.4, veen < 0.2 MPa) or no Tabel 3 subtype: E = E'
E'  = Es · (1 + ν)(1 - 2ν)/(1 - ν) = (26/35) · Es          shown alongside (ν = 0.3)
nu  = 0.3                                                  Richtlijnen beschoeiingen 2022, p. 23 ("ν = 0.2 à 0.3")
psi = max(0, φ' - 30)
```

An engineer ν override (Stage 4) applies to the Mohr-Coulomb set and to the Soilin β below. The in-app deformation
workspace (Stage 6) uses this Mohr-Coulomb E and ν for its elastic part.

The interpolation within a class is the app's own rule; the band is shown next to the value. Example: klei (zh),
vrij vast, qc 3.0 MPa (class 2–4 MPa): E NC = 6 + 0.5·(12 − 6) = 9 MPa; with OCR 2, E OC = 12 + 0.5·(24 − 12) = 18 MPa.

The CSV and the Stage 7 report record the per-layer choices (plastic, transition confirmed, OCR/POP, drainage), the
MC E with its source and ν, so every value can be reproduced.

### 4.5 m-fitting from CPT profile — Stage 5 "Tuning" [IMPLEMENTED — experimental]

Accessible via the **Stage 5 — Tuning ⚗** tab, flagged experimental. The engineer runs fitting per-session and explicitly accepts or rejects the result per layer. The type-default m remains in use until accepted.

**Conceptual basis:**

The HS oedometer law is:

```
Eoed(z) = Eoed,ref * ((sigma_v0'(z) + c'*cot(phi')) / (p_ref + c'*cot(phi')))^m
```

Taking the natural log of both sides gives a straight line in log-log space:

```
Y_j = a + m * X_j
where:
  X_j = ln((sigma_v0'(z_j) + c'*cot(phi')) / (p_ref + c'*cot(phi')))
  Y_j = ln(Eoed,i(z_j))
  a   = ln(Eoed,ref)    -->  Eoed,ref = exp(a)
  m   = slope
```

Both the CPT-derived Eoed,i points and the HS model curve are straight on this log-log plot. **Matching their slopes is equivalent to matching their derivatives d(ln Eoed)/d(ln stress_ratio) = m.** OLS regression finds the m that minimises sum of squared log-residuals, which is the same as best-matching the derivative of both lines.

**Procedure per layer:**

For every CPT reading z_j with qc > 0.02 MPa within the layer:

```
sigma_v0'(z_j) = layered stress at z_j (§4.1)
Eoed,i(z_j)    = Es(qc(z_j)) * 1000              [kPa]  (same α rule and layer options as §4.2)
c_cotphi       = c' * cos(phi') / sin(phi')        (0 for c'=0)

X_j = ln((sigma_v0'(z_j) + c_cotphi) / (p_ref + c_cotphi))
Y_j = ln(Eoed,i(z_j))
```

OLS solution:

```
m_fit    = cov(X,Y) / var(X)                 clamped to [0.30, 1.20]
Eoed_ref = exp(mean_Y - m_fit * mean_X)      [kPa]
R2       = 1 - SS_res / SS_tot               (in log space)
```

**Quality flags:**

| Condition | Flag |
|---|---|
| n < 10 readings | Warning: too few points |
| max(sigma'v0) / min(sigma'v0) < 1.5 | Warning: stress range too small |
| layer top < 0.5 m | Warning: too shallow |
| R2 < 0.50 | Warning: poor fit — heterogeneous layer? |
| R2 0.50-0.70 | Acceptable — review chart |
| R2 >= 0.70 | Good fit |

**Workflow:**

1. Complete Stage 4 (review default stiffness)
2. Open Stage 5 — Tuning ⚗, click "Run fitting"
3. Each layer shows: scatter of CPT data points + blue default line + green fitted line
4. "Accepteer fit" stores m_ovr → Stage 4 immediately recomputes Eoed,ref with new m
5. "Herstel default" reverts to type-default at any time

Because α is evaluated per reading, the point cloud steps at an α class boundary; the Stage 4 note for qc near a boundary flags such layers.

**Engineer control:** accepting a fit sets layer.ovr.m = true and layer.m_ovr = m_fit. Eoed,ref is always recalculated — never stored separately. The Stage 4 inline m input overrides anything, including the fitted value. Changing alpha method (Stage 4) changes both scatter and fitted line — rerun fitting after changing alpha.
### 4.6 Additional parameters [IMPLEMENTED]

```
nu_ur = 0.2        PLAXIS MM 2024.1, p. 77
Rf    = 0.9        PLAXIS MM 2024.1, p. 74 (not exported: read-only in the tested workflow)
K0,nc = 1 - sin φ' PLAXIS MM 2024.1, p. 77 (not exported: PLAXIS derives it)
```

Mohr-Coulomb E, ν and ψ: §4.4.

**Soilin deformation modulus [IMPLEMENTED]:**
```
nu_Soilin = subtype-first lookup, then broad CPT-family fallback (MC_NU_BY_SUBTYPE / MC_NU_BY_TYPE,
            model-params/soil-defaults.js; CSN 73 1001 classes as reproduced in the SCIA Engineer help)
beta      = (1 + nu_Soilin)(1 - 2 nu_Soilin)/(1 - nu_Soilin)   rounded to 3 decimals
Edef      = beta · Eoed,i                                       [kPa]
```

The SOILIN exports (unit table, SCIA db4) carry nu_Soilin with β and Edef; an engineer ν override replaces both ν.

**Stage 1 reduced-stiffness factor r_shear [IMPLEMENTED]:**
```
r_shear = subtype-first lookup, then broad CPT-family fallback

Broad fallback:
  Peat / organic = 0.12
  Soft clay      = 0.14
  Clay           = 0.16
  Sandy clay     = 0.22
  Silty sand     = 0.28
  Sand           = 0.33
  Gravel         = 0.34

Selected EC7 / Tabel 3 subtypes refine this further:
  veen           = 0.10–0.15
  klei           = 0.12–0.22
  leem           = 0.18–0.28
  zand           = 0.28–0.35
  grind          = 0.30–0.35
```

This is a Stage 1 deformation-screening hack only. It does **not** represent a
formal Mohr-Coulomb post-yield modulus from constitutive theory; it is the
current app-side reduced shear-stiffness factor used once the MC-active branch
is triggered in the deformation workspace.

### 4.7 Hydraulic conductivity kh and kv [IMPLEMENTED / PLANNED]

Reference sources used (in order of preference for Belgian practice):

1. **Tabel 2-44** — OVAM (2002): kh richtwaarden per Belgian texture class. Source: I/RA/11461/15.066/JSW, p. 149.
2. **Tabel 2-45** — De Smedt (VUB, 2005): k richtwaarden per USDA texture class. Source: I/RA/11461/15.066/JSW, p. 150.

Both tables give ranges for undisturbed soils (ongestoorde gronden). The report explicitly notes that within a single texture class, values can vary by a factor 10 to 100. In situ measurement always takes priority over table values.

#### Mapping from CPT soil type to kh

The CPT app maps its classified soil types to kh using **Tabel 2-44 (OVAM)** as primary reference, supplemented by Tabel 2-45 for finer granular subdivision. The mapping is:

| CPT type (app) | Belgian texture class (OVAM Tabel 2-44) | kh,min (m/s) | kh,max (m/s) | kh,rep (m/s) |
|---|---|---|---|---|
| Peat / organic | veen (not in OVAM table — De Beer / Tabel 2-46) | 6e-8 | 6e-7 | 2e-7 |
| Clay | klei | < 1.2e-7 | 1.2e-7 | 5e-8 |
| Soft clay | klei (weinig vast) | < 1.2e-7 | 1.2e-7 | 2e-8 |
| Sandy clay | leem; zandige leem; kleiig zand | 1.2e-7 | 1.2e-6 | 5e-7 |
| Silty sand | lemig zand; fijn zand (lower bound) | 1.2e-6 | 1.2e-5 | 3e-6 |
| Sand | lemig zand; fijn zand to middelgrof zand | 1.2e-6 | 2.3e-4 | 1e-5 |
| Gravel | grind | 2.3e-4 | 1.2e-2 | 1e-3 |

**kh,rep** is the representative (geometric mean of range) value pre-filled by the app. The engineer must always review and override with site-specific values or in situ test results.

For the Sand type, the range spans lemig zand to middelgrof zand. Sub-classification using the SB260 subtype (zand los / matig / dicht / zeer dicht) refines this:

| SB260 subtype | kh range (m/s) | kh,rep (m/s) |
|---|---|---|
| zand, los (qc 2-4 MPa) | 1.2e-6 to 1.2e-5 | 3e-6 |
| zand, matig (qc 4-10 MPa) | 1.2e-5 to 1.2e-4 | 4e-5 |
| zand, dicht (qc 10-15 MPa) | 1.2e-4 to 2.3e-4 | 1.5e-4 |
| zand, zeer dicht (qc >= 15 MPa) | 1.2e-4 to 2.3e-4 | 2e-4 |

For Gravel, Tabel 2-45 gives further subdivision:

| Tabel 2-45 textuur | k (m/s) |
|---|---|
| Grof grind | > 0.1 |
| Medium grind | 0.01 to 0.1 |
| Fijn grind | 1e-3 to 1e-2 |

#### kh/kv anisotropy ratio

Source: CUR 2003-7 (referenced in model parameter table).

```
kh/kv = 1    (zand, grind — isotropic)
kh/kv = 3    (klei, leem, fijn zand — layered anisotropy)
kh/kv = 3    (veen — typically higher, but 3 used as conservative minimum)
```

In Plaxis: kx = kh (horizontal), ky = kv = kh / (kh/kv ratio).

#### Design thresholds for infiltration (from §5.2, I/RA/11461/15.066/JSW)

The report provides the following decision thresholds for infiltration design, based on hydraulic conductivity:

| Infiltratiecapaciteit | Design recommendation |
|---|---|
| k > 0.50e-6 m/s | Full infiltration only — no buffer needed |
| 0.10e-6 to 0.50e-6 m/s | Infiltration still effective for RWZI load reduction and groundwater recharge |
| 0.01e-6 to 0.10e-6 m/s | Combine infiltration and buffer (equal volumes) to reduce peak discharges |
| k < 0.01e-6 m/s | Buffer only (if area >= 5000 m²); infiltration contribution negligible |

These thresholds apply to the **in situ measured infiltration capacity**, not to the table-derived kh. The app displays the applicable recommendation based on the kh,rep value, flagged clearly as indicative only.

The Stage 4 implementation currently derives and shows:
- `kh_min`, `kh_max`, `kh_rep`
- `kh/kv`
- `kv_rep`
- infiltration class
- `psi_unsat` suggestion

The CSV export records `kh_ms`, `kv_ms`, `khkv`, `psi_unsat_m`, and the infiltration class. The current PLAXIS material-command export uses **only** `kh_rep` and `kv_rep`, converted from `m/s` to `m/day`.

#### psi_unsat — unsaturated suction head [PLANNED]

Source: Plaxis 2D Manual.

```
psi_unsat = 0.1 m    (zand)
           = 1.0 m    (leem)
           = 3.0 m    (klei)
           = 1.0 m    (veen — approximation)
```

Used in Plaxis groundwater flow boundary conditions for the unsaturated zone above the water table.

### 4.8 PLAXIS material export [IMPLEMENTED]

Stage 4 includes a second export path, in addition to the CSV layer table: a PLAXIS material-command export for the currently active layer model.

After implementation review and testing, the app does **not** attempt to write native `*.matXdb` files directly. Bentley V22+ `*.matXdb` files are XML-based on disk and the public supported workflow is to create project materials through `soilmat` commands or through the PLAXIS UI, then optionally copy those project materials into a reusable global material database from inside PLAXIS itself.

The app therefore exports a plain-text command file. For every interpreted layer, it writes:
- one **Mohr-Coulomb** material command
- one **Hardening Soil** material command

Material names follow:

```
name = safe(CPT_id) + "_L" + layer_index + "_" + safe(subtype) + "_MC"
name = safe(CPT_id) + "_L" + layer_index + "_" + safe(subtype) + "_HS"
```

where `safe(...)` removes or normalises spaces, brackets, commas, and other unsafe characters.

**Drainage type:** chosen per layer in Stage 4 (Drained or Undrained A). Without a choice the default rule applies:

```
IF subtype contains '(lh)' OR '(kh)' OR wording such as 'leemhoudend' / 'klei-/leemhoudend':
    DrainageType = 'Undrained A'
ELSE IF type is Sand or Gravel:
    DrainageType = 'Drained'
ELSE:
    DrainageType = 'Undrained A'
```

The HS stiffnesses are effective (drained) values and hold for Drained and Undrained A alike. The default means:
- clean sand and clean gravel export as `Drained`
- `zand (lh)` and `grind (kh)` export as `Undrained A`
- all clay, loam, peat, and other non-clean granular materials export as `Undrained A`

**Properties written for Mohr-Coulomb (`SoilModel = 2`):**
- `Identification`
- `SoilModel`
- `DrainageType`
- `gammaUnsat`
- `gammaSat`
- `ERef` (E of Tabel 13, else E'; §4.4)
- `nu` (0.3, or the engineer ν)
- `cRef = max(c', 0.1)`
- `phi`
- `psi`
- `PermHorizontalPrimary`
- `PermVertical`

**Properties written for Hardening Soil (`SoilModel = 3`):**
- `Identification`
- `SoilModel`
- `DrainageType`
- `gammaUnsat`
- `gammaSat`
- `E50Ref`
- `EOedRef`
- `EURRef`
- `PowerM`
- `pRef = 100`
- `cRef = max(c', 0.1)`
- `phi`
- `psi`
- `OCR` or `POP` (only for a layer marked overconsolidated, OCR > 1 or POP > 0)
- `PermHorizontalPrimary`
- `PermVertical`

**Properties intentionally not written in the current PLAXIS command export:**
- `RF`
- `nuUR`
- `K0NC`
- `cu`
- `psi_unsat`

Rationale:
- `RF` caused a read-only property error in the tested PLAXIS workflow.
- `nuUR` and `K0NC` are intentionally left to PLAXIS to calculate or manage automatically in the current workflow.
- `cu` is not required for `Undrained A`, which uses effective parameters.
- `psi_unsat` is available in the app but is not yet written by the export.

**Hydraulic conductivity units:**

The app stores and displays the representative conductivity values in `m/s`, but the PLAXIS material command export converts them to `m/day` before writing:

```
k_plaxis = 86400 * k_app
```

so:

```
PermHorizontalPrimary = 86400 * kh_rep
PermVertical          = 86400 * kv_rep
```

**Engineer workflow:**
1. Review and, if needed, override the final Stage 3 parameters and Stage 4 stiffness/hydraulic values.
2. Export the PLAXIS command file from Stage 4.
3. Run the commands inside a PLAXIS project to create the project materials.
4. If a reusable `*.matXdb` is needed, copy the created project materials into the global PLAXIS material database from inside PLAXIS.

---

## Known limitations

**Robertson single-pass:** Stage 2 uses fixed preliminary unit weights (`γ_unsat = 17`, `γ_sat = 18 kN/m³`) and, when available, corrects `qc` to `qt` using `u2` and net area ratio `a`. This is still a preliminary classification-stage estimate, not a final stress model.

**Eurocode / NEN Table 3 order and Rf ranges:**

| Gate | Rf range | qc condition | Result |
|---|---|---|---|
| Grind | < 1% | qc ≥ 10 | Gravel |
| Grind, leem- of kleihoudend | 1–2% | qc ≥ 10 | Gravel |
| Zand | < 1% | qc ≥ 2 | Sand |
| Leem- of kleihoudend zand | 1–2% | qc ≥ 2 | Sand |
| Leem | 2–4% | qc ≥ 0.4 | Sandy clay |
| Zandhoudende leem | 1–3% | qc ≥ 0.4 | Sandy clay |
| Klei | 3–6% | qc ≥ 0.4 | Clay |
| Klei zandhoudend | 2–5% | qc ≥ 0.4 | Clay |
| Veen | > 6% | qc ≥ 0.2 | Peat / organic |

Within each gate, qc determines consistency (weinig vast / matig vast / vrij vast / vast) or compaction (los / matig / dicht / z.dicht).

**Overlap handling:** because the table itself overlaps, the app resolves matches in the same order as the table rows: grind, zand, leem, klei, veen.

**Thin-layer merge direction:** upward only. The topmost segment is never merged regardless of t_min.

**Ratios per class:** m, r and k follow the published Belgian practice (BGGG TA20 (2018) p. 92, TA02 (2011) p. 83, TA16 (2015) p. 75); they are correlations, not measurements in the layer. A softer set is not automatically conservative: it raises the predicted displacements, but it can lower or raise wall moments and support forces. m, r and k are overridable per layer; method B (E50,ref = Eoed,ref, Eur,ref = 3·E50,ref) remains an option.

**Stiffness from the CPT:** back-analysed moduli have ranged from 0.38 to 4.15 × the CPT-derived value; where stiffness governs a check, a low and a high estimate (or tests) remain the rule.

**m fitting:** Stage 5 fitting is implemented, but remains an engineer-accepted override rather than an automatic replacement of the type default.

**Cohesion term in Eoed,ref:** a = c'·cot φ' as in PLAXIS MM 2024.1 eq. [152]. The export floor cRef = 0.1 kPa changes Eoed at σ'v0 slightly for cohesionless layers (up to about 2 % for a shallow layer).

**Peat:** HS is not the indicated model for very compressible soil; Soft Soil (Creep) is the indicated model for peat.

---

---

## Multi-CPT Project — Architecture and Design [PLANNED]

This section documents the design for extending the single-CPT tool into a full multi-CPT project workflow. The existing 5-tab analysis view (Stages 1–5) is preserved unchanged and continues to work for a single CPT. The multi-CPT layer sits above it.

---

### Project structure — three phases

The multi-CPT workflow has three distinct phases, accessible via a phase switcher in the top banner:

```
Phase A — Analysis    : single-CPT view (the existing 5-tab system)
Phase B — Correlation : cross-CPT layer matching
Phase C — Section     : geological cross-section visualisation
```

A project can contain 1 to N CPTs. With a single CPT, Phase B and C are still available but trivially simple.

---

### UI architecture [PLANNED]

#### Top banner (always visible, above the nav bar)

```
┌─────────────────────────────────────────────────────────────────────┐
│ 📁 Bosrede 2A     CPT-1 ✓  CPT-2 ✓  CPT-3 ⚡  + Add CPT          │
│                   [Analysis]  [Correlation]  [Cross-section]         │
└─────────────────────────────────────────────────────────────────────┘
```

- **Project name** (editable, click to rename)
- **CPT tabs** — one tab per loaded CPT:
  - ✓ = analysis complete through Stage 4 (layers confirmed)
  - ⚡ = loaded but not yet fully analysed
  - ✗ = load error
  - Active CPT highlighted
  - "+ Add CPT" button opens file picker or drag target
- **Phase switcher** — three buttons: Analysis | Correlation | Cross-section
  - Analysis: shows the 5-tab stage nav below
  - Correlation: replaces the 5-tab view with the correlation panel
  - Cross-section: replaces the 5-tab view with the section canvas

The 5-tab nav (Load, Classification, Layer ID, Model, Tuning) is only visible in Analysis phase. The CPT tabs and phase switcher are always visible.

#### Backward compatibility

With a single CPT loaded, the UI is nearly identical to the current single-CPT tool. The banner adds one row at the top. Phase B shows a message "Load at least 2 CPTs for correlation." Phase C shows a message "Load at least 2 CPTs for cross-section." The existing behaviour of all 5 stages is unchanged.

---

### State architecture [PLANNED]

#### Project-level state

```javascript
PROJECT = {
  name: 'Bosrede 2A',
  cpts: [CPT_STATE, CPT_STATE, ...],  // one per loaded CPT
  activeCptIdx: 0,                     // which CPT is shown in the 5-tab view
  correlations: [],                    // cross-CPT layer matches (Phase B output)
  sectionOrder: [0, 1, 2],            // CPT indices in section-left-to-right order
}
```

#### Per-CPT state (CPT_STATE)

Identical to the current `S` object, extended with:

```javascript
{
  // existing S fields (data, wt, elev, classified, layers, tuning, etc.)
  ...S,

  // new project-level fields
  id:       'CPT-1',          // display name, editable
  x:        0.0,              // easting coordinate (m)
  y:        0.0,              // northing coordinate (m)
  // elev already exists (m TAW from ZID or override)
}
```

#### Active CPT proxy

`S` (the global used by all existing functions) is a live reference to `PROJECT.cpts[PROJECT.activeCptIdx]`. Switching CPTs reassigns this reference:

```javascript
function selectCpt(idx){
  PROJECT.activeCptIdx = idx;
  S = PROJECT.cpts[idx];       // all existing functions pick up new state
  renderActiveCptBanner();
  goS(0);                      // reset to Stage 1 of new CPT
}
```

All existing functions (parseGEF, runClass, detectLayers, hsParams, renderModel, fitLayer, etc.) reference `S` and require no changes.

---

### Phase A — Analysis

Unchanged. The 5-tab stage nav operates on the currently selected CPT (S = PROJECT.cpts[active]). The only addition is that after loading a file, the CPT's `id` is set from the filename (stripping `.GEF`), and `x` / `y` coordinates can be entered in Stage 1.

#### Stage 1 additions for multi-CPT

In Stage 1 (Load & preview), two additional fields appear in the metadata grid:
- **CPT name** — editable text input (default: filename without extension)
- **X coordinate (m)** — numeric input, local or RD coordinate system
- **Y coordinate (m)** — numeric input

These feed into Phase B and C. They are optional for single-CPT use.

---

### Phase B — Cross-CPT Correlation [PLANNED]

#### Goal

Find which layers in CPT-A correspond to the same geological unit as layers in CPT-B (and CPT-C, etc.). The result is a set of **correlated layer groups** — each group contains one layer per CPT (or a gap marker where the layer is absent).

#### Coordinate system

All correlations are done in **absolute elevation (m TAW)**, not depth. This requires a confirmed surface elevation for each CPT. If a CPT has no elevation set, it is flagged and excluded from correlation.

```
layer_top_TAW    = CPT.elev - layer.top    [m TAW]
layer_bot_TAW    = CPT.elev - layer.bot    [m TAW]
layer_mid_TAW    = (layer_top_TAW + layer_bot_TAW) / 2
```

#### Distance between CPTs

```
distance(A, B) = sqrt((Ax - Bx)^2 + (Ay - By)^2)    [m, horizontal]
```

#### Correlation algorithm

**Step 1 — Build candidate pairs (per CPT pair)**

For each pair of CPTs (A, B):
For each layer L_A in CPT-A:
  For each layer L_B in CPT-B:
    Compute match_score(L_A, L_B)

**Match score:**

```
elevation_overlap:
  top_A = layer_A.top_TAW,  bot_A = layer_A.bot_TAW
  top_B = layer_B.top_TAW,  bot_B = layer_B.bot_TAW
  overlap_m  = max(0, min(top_A, top_B) - max(bot_A, bot_B))
  union_m    = max(top_A, top_B) - min(bot_A, bot_B)
  IoU        = overlap_m / union_m    (Intersection over Union, 0–1)

elevation_gap:
  gap_m = max(0, max(bot_A, bot_B) - min(top_A, top_B))
  gap_tolerance = 0.30 + 0.01 * distance(A,B)    [m, grows 1cm per meter distance]
  gap_score = max(0, 1 - gap_m / gap_tolerance)

type_score:
  'ok'  = same CPT type             → 1.0
  'adj' = adjacent/compatible type  → 0.5
  'bad' = incompatible type         → 0.0
  (uses existing COMPAT matrix)

qc_score:
  qc_ratio = min(avgQc_A, avgQc_B) / max(avgQc_A, avgQc_B)    [0–1]
  (penalises large qc differences, allowing for natural variation)

match_score = 0.5 * IoU + 0.3 * gap_score + 0.15 * type_score + 0.05 * qc_score
```

If match_score < 0.25 → no match (layers are unrelated).

**Step 2 — Greedy assignment**

Sort all candidate pairs by match_score descending. Assign greedily: accept a pair if neither layer has been matched yet. Result: a set of matched pairs for each CPT-CPT combination.

**Step 3 — Group transitivity**

If A-B and B-C have matches, and A-C also has a match, merge into a triple group. Use union-find (disjoint set) to propagate matches across all CPTs.

Formally: each matched pair creates an edge in a graph where nodes are (CPT_idx, layer_idx). Connected components of this graph become correlated groups.

**Step 4 — Gap detection**

For each correlated group, check which CPTs are missing from the group. A CPT is "missing" if:
- Its surface elevation is within the expected elevation range of the group (i.e., the group should be present in that CPT's depth range)
- But no layer from that CPT was assigned to the group

If missing: the layer is either:
- **Absent** (pinched out, eroded, not deposited) — flagged with a gap marker
- **Not resolved** (classification ambiguity, thin layer merged away) — flagged differently

Heuristic: if the CPT's qc profile in the expected elevation range shows the same soil type as the group, it was likely merged or not detected. Otherwise it is genuinely absent.

**Step 5 — Manual override**

The engineer can in Phase B:
- Manually link two layers that the algorithm did not match
- Break an automatically created link
- Mark a gap as "pinched out" or "not resolved"
- Reorder CPTs along the section

#### Limitations and failure modes

- **Dipping stratigraphy:** if layers dip steeply, the elevation-based IoU underestimates correlation. The gap_tolerance partially compensates via the distance term. If the dip is known (e.g. from geological maps), the engineer can apply a dip correction to the expected elevations before running correlation — not automated in Phase B, but documented as a manual workflow.

- **Faulted or disturbed ground:** the algorithm assumes continuous (or gently varying) stratigraphy. If there is a fault between CPTs, the algorithm may produce spurious matches. Phase B provides a visual comparison table (see below) to detect this.

- **Only 2 CPTs:** transitivity step is trivially satisfied. Match score is the only criterion.

- **Unequal depth ranges:** CPT-A may be deeper than CPT-B. Layers below CPT-B's toe are automatically marked as "not sampled" in CPT-B.

#### Phase B UI — Correlation table

A matrix view: rows = correlated groups (sorted by mean elevation, top to bottom), columns = CPTs (sorted by section distance left to right).

```
Group │ Elev. range (TAW) │  CPT-1  │  CPT-2  │  CPT-3
──────┼───────────────────┼─────────┼─────────┼──────────
  1   │ +68.5 to +67.0   │  zand   │  zand   │  zand ✓
  2   │ +67.0 to +64.5   │  klei   │  klei   │  ─── ⚠
  3   │ +64.5 to +62.0   │  leem   │  leem   │  leem ✓
  4   │ +62.0 to +58.0   │  ─── ⚠ │  zand   │  zand ✓
  5   │ +58.0 to +54.0   │  zand   │  zand   │  zand ✓
```

- ✓ = matched, good confidence (score > 0.7)
- ~ = matched, moderate confidence (score 0.4–0.7), shown with amber highlight
- ─── ⚠ = gap (layer absent or not detected in this CPT)

Each cell is clickable to:
- View that CPT's layer detail (depth, avgQc, subtype)
- Manually link/unlink
- Override gap classification

Below the table: "Run auto-correlation" button + match confidence summary.

---

### Phase C — Cross-section [PLANNED]

#### Goal

Render a geological cross-section: vertical slice through the ground showing all correlated layers as colored bands between CPT positions, with correct absolute elevations.

#### Projection onto the section plane

The section is a vertical plane through the CPT positions. With N CPTs at (xi, yi), the section line is the best-fit straight line (PCA of the XY coordinates). Each CPT is projected onto this line:

```
centroid = mean(xi, yi)
[dx, dy] = first eigenvector of cov([[xi-cx], [yi-cy]])    (unit vector along section)

section_distance(i) = (xi - cx) * dx + (yi - cy) * dy    [m]
```

CPTs are then sorted by section_distance. The engineer can manually reorder if the auto-sort is wrong (e.g. for a non-straight section through 3+ CPTs).

#### Canvas coordinate system

```
canvas_x = margin_left + (section_distance - min_section_dist) / total_section_length * canvas_width
canvas_y = margin_top  + (max_elev_TAW - elev_TAW) / elev_range * canvas_height
```

Scale bars shown for both horizontal (m) and vertical (m TAW) axes.

#### Rendering layers (correlated groups)

For each correlated group:
1. Collect (section_distance, top_TAW, bot_TAW) for each CPT that has this layer
2. Sort by section_distance
3. Draw a polygon:
   - Upper edge: line connecting (sd_i, top_TAW_i) for all CPTs with this layer
   - Lower edge: line connecting (sd_i, bot_TAW_i) for all CPTs with this layer, reversed
   - Fill with the soil type color (SCFILL)
   - Stroke with a thin dark line

**Pinch-out handling (gap CPTs):**

If CPT-B is missing from a correlated group (gap), but CPT-A and CPT-C both have it:
- Interpolate the expected layer at CPT-B: `top_B_interp = interp(top_A, top_C, dist_A, dist_B, dist_C)`
- Draw the polygon as if the layer tapers to zero thickness at CPT-B's position:
  - Taper point: `(sd_B, (top_B_interp + bot_B_interp) / 2)` — a pinch point
  - The polygon narrows to this point on both upper and lower edges
- Draw a vertical dashed line at CPT-B's position indicating the gap

**No-match layers (layer present in only one CPT):**

Draw as a lens shape: the polygon is triangular, tapering from full thickness at the CPT position to zero at a distance of `d_taper = min(0.5 * distance_to_nearest_neighbor, 5.0)` on each side.

**Unresolved zones (CPTs with completely different stratigraphy):**

If two adjacent CPTs have zero matched groups between them: draw a vertical hatched zone between them labelled "Stratigrafie niet gecorreleerd." The engineer should inspect both CPTs and either (a) add a manual boundary, or (b) accept that the ground conditions are genuinely discontinuous.

#### CPT columns at their positions

At each CPT's section_distance position, draw a narrow vertical column (width = 10–15px) showing:
- The soil-type color per layer (same as the polygon fill)
- The CPT identifier at the top
- Depth/elevation labels at layer boundaries

#### Water table line

For each CPT that has a confirmed water table and surface elevation, plot the WT at `elev_wt_TAW = CPT.elev - CPT.wt`. Connect the WT points between CPTs with a blue dashed line. Mark with "Freatisch oppervlak" label.

#### Scale, legend, export

- Horizontal and vertical scale bars
- Legend: soil type color swatches + labels
- 1:1 vs exaggerated vertical scale toggle (geotechnical cross-sections typically exaggerate vertical 2–5×)
- Export as SVG (button) or PNG

#### Limitations

- **Non-planar sections:** the projection assumes a straight line. For curved sections (e.g. following a road alignment), the user must split into multiple straight sub-sections.
- **Vertical exaggeration:** geological cross-sections routinely use 2–5× vertical exaggeration to make thin layers visible. The default is 2×, with a slider.
- **Interpolation between CPTs:** linear interpolation of layer boundaries is the default. This is geologically naive (layers can dip, lens, erode) but is correct as a first approximation. The engineer must use geological judgement.
- **No fault modelling:** discontinuities across faults are represented as gaps only.

---

### Implementation sequence [PLANNED]

1. **Refactor state** — wrap S into PROJECT.cpts[], implement selectCpt() proxy
2. **Top banner** — CPT tabs, project name, phase switcher HTML + CSS
3. **Stage 1 additions** — CPT name, X/Y coordinate inputs
4. **Multi-CPT upload** — drag multiple files, add-CPT button
5. **Phase B** — correlation algorithm, correlation table UI, manual link/unlink
6. **Phase C** — section projection, SVG renderer, pinch-out, legend, export

Stages 1–5 of the per-CPT analysis require no changes.

---

## Stage 6 — First engineering use cases from a single CPT [DRAFT / REVIEW]

### Scope

Stage 6 is the first step from **soil interpretation** to **engineering use**. To keep the first implementation basic and auditable, Stage 6 should initially work on **one CPT only**:

- use the layered profile from Stages 2–5
- use the current phreatic level and layer parameters from Stages 3–5
- produce a simple, vertically resolved engineering estimate
- avoid 2D / 3D groundwater flow or full FEM at this stage

This section outlines **three candidate features** for review before implementation.

### Stage 6 combination policy [Belgium]

To keep the Stage 6 tools transparent in Belgian practice, each application should expose the relevant combination route instead of hiding it:

- **Bearing capacity**
  - Belgian EC7 **ULS**
  - default = **governing of DA1/1 and DA1/2**
  - `DA1/1 = 1.35 * Gk + 1.50 * (Qlead + psi0 * Qother)` with M1 soil strengths
  - `DA1/2 = 1.00 * Gk + 1.30 * (Qlead + psi0 * Qother)` with M2 soil strengths
  - user may inspect `DA1/1` or `DA1/2` separately

- **Settlement**
  - **SLS**
  - default = **quasi-permanent** combination
  - `frequent` and `characteristic` remain selectable for shorter-term serviceability screening

- **Dewatering**
  - **SLS only**
  - use the **characteristic expected drawdown** directly
  - do **not** factor the drawdown by EC7 ULS partial factors in this module

- **Beam / slab on Winkler**
  - **SLS** combination selectable for deflection
  - default = **quasi-permanent** for long-term deflection
  - **ULS** action set selectable for reinforcement
  - default = **Eq. 6.10 A1** for ordinary building gravity loading in this screening tool

### Bearing capacity [IMPLEMENTED]

The current Stage 6 bearing-capacity tool is a **shallow-foundation ULS
screening model** based on the classical Brinch Hansen / EC7 Annex D
format.
It evaluates drained and undrained resistance versus founding depth and
then converts the result either to Belgian EC7 design resistance or to
a legacy global-factor allowable resistance.

#### General reference form

For the drained route, the full general form is:

```
q_ult,d = c' * Nc * sc * dc * ic * gc * bc
        + q' * Nq * sq * dq * iq * gq * bq
        + 0.5 * gamma' * B' * Ngamma * sg * dgamma * igamma * ggamma * bgamma
```

For the undrained route (`phi' = 0`):

```
q_ult,u = q + (pi + 2) * cu * scu * dcu * icu * gcu * bcu
```

with:

- `B' = B - 2eB`, `L' = L - 2eL` the effective dimensions used for the
  shape-factor route
- `q' = sigma'v0(Df)` and `q = sigmav0(Df)`
- `gamma'` taken from the active layer at the founding depth
- `Nc`, `Nq`, `Ngamma` the bearing-capacity factors
- `s*`, `d*`, `i*`, `g*`, `b*` the shape, depth, load-inclination,
  ground-slope, and base-tilt factors

#### Current app assumptions

The present implementation is intentionally narrower than the full
general form:

- vertical load only, so `H = 0` and no load-inclination factors
- level ground and horizontal base, so no ground-slope or base-tilt
  factors
- eccentricity is only used to derive effective dimensions for the
  shape-factor route; it does **not** yet trigger a full inclined /
  eccentric-load bearing verification
- therefore `i* = g* = b* = 1`

Under those assumptions the app evaluates:

```
q_ult,d = c' * Nc * sc * dc
        + q' * Nq * sq * dq
        + 0.5 * gamma' * B' * Ngamma * sg * dgamma

q_ult,u = q + 5.14 * cu * scu * dcu
```

#### Bearing-capacity factors

The current app now uses the **EC7 Annex D rough-base** `Ngamma` form:

```
Nq = exp(pi * tan(phi')) * tan^2(45deg + phi'/2)
Nc = (Nq - 1) / tan(phi')              for phi' > 0
Nc = pi + 2 = 5.14                    for phi' = 0
Ngamma = 2 * (Nq - 1) * tan(phi')
```

The previous implementation used the larger Vesić
`Ngamma = 2 * (Nq + 1) * tan(phi')`. The app now stays with the Annex D
recommendation because Stage 6 is primarily an EC7-oriented screening
tool, and the rough-base Annex D value is slightly more conservative and
easier to audit against the code text.

#### Shape factors used in the app

For non-strip foundations the app uses the **effective-dimension** plan
ratio

```
r = B' / L'      with B' <= L'
```

and for strip foundations it sets `r = 0`.

The user can choose between:

- `Brinch Hansen / Annex D` (default): derive shape factors from `r`
- `Conservative`: force all shape factors to `1.0`

The current implementation uses the Brinch Hansen / Annex D style shape
factors:

```
sq = 1 + r * sin(phi')
sc = (sq * Nq - 1) / (Nq - 1)         for phi' > 0
sc = 1 + 0.2 * r                      for phi' = 0
sgamma = max(0.6, 1 - 0.3 * r)
scu = 1 + 0.2 * r
```

So:

- strip footing: `r = 0`, therefore `sq = sc = sgamma = scu = 1`
- square footing / pad: `r = 1`
- rectangular pad / raft: `r = B' / L'`
- circular footing screened in the rectangular interface: use `B = L`,
  `eB = eL = 0`, so `r = 1`

If the conservative toggle is selected, the app instead uses:

```
sq = sc = sgamma = scu = 1.0
```

#### Depth factors used in the app

Define:

```
eta = Df / B'
k = eta                  for eta <= 1
k = atan(eta)            for eta > 1
```

The current app applies:

```
dq = 1 + 2 * tan(phi') * (1 - sin(phi'))^2 * k
dc = dq - (1 - dq) / (Nc * tan(phi'))      for phi' > 0
dc = 1 + 0.4 * k                           for phi' = 0
dgamma = 1.0
dcu = 1 + 0.4 * k
```

The depth factors therefore increase the `c'` and `q'` terms for deeper
embedment, while the `Ngamma` term keeps `dgamma = 1.0`.

#### Resistance conversion

The app then converts the ultimate resistance to the displayed capacity
using either the Belgian EC7 route or a legacy global factor:

```
q_d = q_ult / gamma_Rd
q_allow = q_ult / xi
```

Belgian EC7 handling remains:

- `DA1/1`: M1 soil strengths
- `DA1/2`: M2 soil strengths
- the app reports the governing result by default

#### Still outside the current model

The current bearing-capacity screening still does **not** model:

- horizontal load inclination factors
- ground-slope factors
- base-tilt factors
- separate sliding checks
- full effective-area resistance `R = q * A'` after eccentricity
- layered failure mechanisms beyond the active founding layer at each depth
- the full three-case groundwater averaging rule for the `0.5 * gamma' * B' * Ngamma` term

These omissions are deliberate simplifications for a first-pass
screening tool and are stated in the UI notes.

### Option A — Dewatering impact estimator [DRAFT]

#### Goal

Estimate how a change in phreatic head affects the groundwater level and the effective stress profile beneath / around a dewatered zone, using an analytical method from the groundwater literature.

#### Intended user workflow

1. User starts from one CPT with a known ground level and default water table
2. User sets:
   - initial phreatic level / head
   - target lowered head
   - geometry assumption (first-pass: circular pit or equivalent radius, or line dewatering / trench)
   - optional hydraulic conductivity per layer or representative global value
3. Program estimates the phreatic drawdown profile analytically
4. Program recalculates:
   - water table at the CPT
   - pore pressure `u(z)`
   - effective stress `σ'v(z)`
   - indicative impact on `E_oed,ref` / settlements if linked later

#### First-pass analytical basis

For a first implementation, use a **Dupuit-Thiem style steady-state analytical approach**:

- unconfined aquifer: Dupuit approximation
- confined aquifer: Thiem equation

Possible basic formulas:

**Confined aquifer, radial steady flow:**
```
Q = 2 * pi * k * H * (h0 - hw) / ln(R / rw)
```

**Unconfined aquifer, Dupuit approximation:**
```
Q = pi * k * (h0^2 - hw^2) / ln(R / rw)
```

where:
- `k` = hydraulic conductivity
- `h0` = initial head
- `hw` = target head at well / excavation
- `R` = radius of influence
- `rw` = equivalent well radius

For the radius of influence, a simple engineering first pass can use a **Sichardt-type estimate**:
```
R ≈ C * s * sqrt(k)
```

where:
- `s` = drawdown
- `k` in m/s
- `C` = empirical factor per chosen convention

#### Outputs

- estimated head at CPT location
- updated water table elevation
- updated `u(z)` and `σ'v(z)` profiles
- table / plot of drawdown versus depth or distance
- optional “before / after dewatering” profile comparison

#### Why it fits this app

- directly reuses the current water-table-aware stress calculation
- does not require a finite element groundwater model
- is useful for excavation and temporary works screening

#### Limitations / caveats

- strongly idealised steady-state flow
- layered anisotropy and leakage are simplified or ignored
- one-CPT mode means lateral heterogeneity is not modelled explicitly
- should be presented as a **screening tool**, not a permit-grade groundwater study

#### Draft references

- Dupuit, J. (1863). *Études théoriques et pratiques sur le mouvement des eaux*.
- Thiem, G. (1906). *Hydrologische Methoden*.
- Sichardt, W. (1928). empirical radius-of-influence relation for dewatering practice.
- Bear, J. (1979). *Hydraulics of Groundwater*.

### Option B — Settlement estimator [DRAFT]

#### Goal

Estimate 1D settlement beneath a simple loaded foundation using the CPT-derived layered profile.

#### Intended user workflow

1. User chooses foundation type:
   - slab
   - strip footing
   - isolated footing
2. User enters geometry:
   - width `B`
   - length `L` where relevant
   - founding depth `Df`
3. User enters load:
   - characteristic / design load
   - optionally self-weight and surcharge separately
4. Program calculates vertical stress increase with depth along the centreline
5. Program integrates settlement over the compressible layers

#### First-pass analytical basis

Use a classical **1D constrained settlement approach**, linked to the CPT-derived `E_oed`:

For each layer increment:
```
dS = (delta_sigma_v / E_oed,used) * dz
```

Total settlement:
```
S = integral(dS) ≈ sum((delta_sigma_v,i / E_oed,i) * dz_i)
```

Stress increase beneath the centreline can be obtained analytically from influence-factor methods:

- strip footing: Boussinesq / elastic influence factors in 2D plane strain approximation
- rectangular footing / slab patch: Boussinesq-based rectangular loaded area solution
- practical implementation option: Newmark / Fadum style influence factors

General form:
```
delta_sigma_v(z) = q_net * I_z(B, L, z)
```

where:
- `q_net` = net foundation pressure
- `I_z` = vertical stress influence factor

#### First-pass options for stiffness choice

To keep it simple, the first version should allow:

1. `E_oed,ref` from Stage 4 + stress correction to depth, or
2. direct use of `E_oed,i` / tuned `m` profile from Stage 5

This gives a settlement profile that is fully traceable back to the CPT.

#### Outputs

- total estimated settlement
- settlement contribution per layer
- stress increase with depth along the centreline
- plot:
  - `delta_sigma_v(z)`
  - `E_oed(z)`
  - cumulative settlement `S(z)`

#### Why it fits this app

- directly uses the current layered CPT-derived stiffness model
- naturally benefits from Stage 5 tuning of `m`
- produces a useful geotechnical screening result without needing FEM

#### Limitations / caveats

- first version is 1D / centreline only
- no raft redistribution, no edge effects, no nonlinear bearing interaction
- immediate settlement only unless consolidation is added later
- should be labelled as **screening / preliminary design**

#### Draft references

- Terzaghi, K. & Peck, R.B. (1967). *Soil Mechanics in Engineering Practice*.
- Poulos, H.G. & Davis, E.H. (1974). *Elastic Solutions for Soil and Rock Mechanics*.
- Newmark, N.M. influence chart method for vertical stress under loaded areas.
- Boussinesq, J. (1885). elastic stress solution for a loaded half-space.

### Option C — Slab bending and reinforcement estimator [DRAFT]

#### Goal

Calculate the design bending moment in a simple slab strip and determine the required reinforcement area according to Eurocode 2.

#### Intended user workflow

1. User sets:
   - slab width / design strip width
   - slab thickness `h`
   - exposure class and durability assumptions
   - concrete class (default e.g. `C30/37`)
   - steel grade (default e.g. `BE500S`)
   - load / line load / soil reaction assumption
2. Program calculates:
   - design bending moment
   - effective depth `d`
   - recommended EC2 nominal cover `c_nom`
   - required steel area `A_s,req` for the modelled strip width
3. Program returns:
   - required `mm²/m` when `b = 1.0 m`, otherwise total `mm²` over the entered strip width
   - EC2 durability audit for the chosen exposure
   - optional bar spacing suggestions later

#### First-pass analytical basis

This is the simplest option mathematically, but it is also the least directly CPT-driven unless tied to a soil reaction model.

For a basic reinforced-concrete strip:
```
M_Ed = function(load, support model, strip width)
```

Beam / slab-on-soil coordinates:
- `x` is the 1D analysis direction. `L`, patch start/end, point-load position, and the response charts all live along `x`.
- `b` is the model strip width perpendicular to `x` in plan. It converts `k_s` to a line spring and sets the EC2 section width.
- `h` is the vertical section depth.
- `B` is the bearing/contact width used to derive `k_s`; it is not automatically the same modelling quantity as `b`.
- The UI asks for the analysis direction first: slab strip direction, along the wall/beam length, or across the footing width. This changes how labels and the geometry preview are read, not the 1D equation itself.

Then:
```
d = h - c_nom - phi_bar / 2
z ≈ 0.9 * d
f_yd = f_yk / gamma_s
```

Required steel:
```
A_s,req = M_Ed / (z * f_yd)
```

In the implemented beam / slab-on-soil route, `M_Ed` is not held constant while `h`
changes. The same height also changes the strip stiffness `EI`, the elastic-foundation
characteristic length, and therefore the ULS moment envelope. A larger `h` usually
reduces deflection and increases the effective depth `d`, but it can still increase
`A_s,req` if the recalculated `M_Ed` grows faster than the lever-arm benefit. For a
standalone section check with an externally fixed moment, `M_Ed` should be kept separate
from the soil-supported beam solve.

#### Durability / cover route now intended for Stage 6

The beam / slab-on-Winkler tool should not ask the engineer to guess `c_nom` first. It should derive the recommended cover from EC2 durability logic and still allow an explicit override.

Use the following EC2 route:

1. **Exposure class selection**
   - use the EC2 / EN 1992-1-1 Table 4.1 exposure classes
   - the dropdown should spell out the meaning of the class, e.g.:
     - `XC2 = wet, rarely dry`
     - `XC4 = cyclic wet and dry`
     - `XD3 = chlorides, cyclic wet and dry`
     - `XF4 = freeze-thaw, severe`

2. **Structural class**
   - start from `S4`
   - modify per EC2 Table 4.3N:
     - `+2` for 100-year design working life
     - `-1` for design working life `<= 25 years`
     - `-1` if `fck` reaches the exposure-dependent high-strength threshold
     - `-1` for slab-like geometry
     - `-1` for special quality control
   - clamp to `S1 ... S6`

3. **Durability cover**
   - get `c_min,dur` from EC2 Table 4.4N using structural class and exposure column
   - for `XF` and `XA`, use the corrosion-cover fallback route:
     - `XF1`, `XF2`, `XF3`, `XA1`, `XA2` -> `XC4`
     - `XF4`, `XA3` -> `XD3`
   - note in the app that XF/XA concrete mix requirements still need a separate EN 206 durability check

4. **Bond cover**
   - `c_min,b = phi_bar`
   - add `5 mm` if `d_g > 32 mm`

5. **Nominal cover**
   - `c_min = max(c_min,b, c_min,dur, 10)`
   - `c_nom,raw = c_min + Delta c_dev + extra_ground_cast`
   - if cast against prepared ground, `c_nom >= 40 mm`
   - if cast against unprepared ground, `c_nom >= 75 mm`
   - round `c_nom` up to the next `5 mm`

6. **Engineer override**
   - the engineer may override `c_nom`
   - if the override is lower than the EC2 recommendation, the app should keep it visible but show a warning

This gives a fully auditable Stage 6 durability output:
- selected exposure class and meaning
- structural class
- `c_min,dur`
- `c_min,b`
- `c_min`
- `Delta c_dev`
- ground-cast additions / floors
- recommended `c_nom`
- actual `c_nom` used in the reinforcement calculation

#### How CPT could enter later

In a later stage, the slab could be linked to a **Winkler subgrade model** using CPT-derived subgrade stiffness:

```
q = k_s * w
```

where:
- `k_s` = modulus of subgrade reaction estimated from CPT-derived stiffness
- `w` = settlement / slab deflection

But for the first version, the slab reinforcement calculation can remain a **simple structural calculator** with user-defined moment input or idealised support condition.

#### Outputs

- design moment `M_Ed`
- effective depth `d`
- required steel area `A_s,req`
- optional minimum reinforcement check

#### Why it fits this app

- easiest to implement mathematically
- directly useful for preliminary concrete sizing

#### Limitations / caveats

- weakest coupling to the CPT unless subgrade modelling is added
- structural design should stay within a narrow, explicit scope
- not a substitute for a full slab-on-grade structural model

#### Draft references

- EN 1992-1-1 (Eurocode 2): Design of concrete structures.
- NBN EN 1992-1-1 Belgian National Annex.
- classic slab / RC design formulas for singly reinforced rectangular sections.

### First recommendation

If Stage 6 must remain **basic, geotechnical, and clearly tied to the CPT**, the best first candidate is:

1. **Settlement estimator**

Reasons:
- strongest link to the CPT-derived `E_oed` and tuned `m`
- directly uses the profile already built in Stages 1–5
- analytically feasible in 1D
- useful for early foundation screening

Second candidate:

2. **Dewatering impact estimator**

Reasons:
- also strongly geotechnical
- elegant analytical basis
- useful for temporary works and excavation screening
- but needs more assumptions on lateral geometry and permeability

Third candidate:

3. **Slab reinforcement estimator**

Reasons:
- easiest math
- structurally useful
- but least directly connected to the CPT unless a soil-reaction model is added


## References

- Robertson, P.K. (1990). Soil classification using the CPT. Canadian Geotechnical Journal, 27(1), 151-158.
- Robertson, P.K. (2016). Cone penetration test (CPT)-based soil behaviour type (SBT) classification system — an update. Canadian Geotechnical Journal, 53(12), 1910-1927.
- Robertson, P.K. & Wride, C.E. (1998). Evaluating cyclic liquefaction potential using the CPT. Canadian Geotechnical Journal, 35, 442-459.
- CUR Rapport 166 (2005). Damwandconstructies. SBRCURnet.
- CUR 2003-7. Cited only for the kh/kv anisotropy ratio (§4.7); the HS stiffness chain does not use it.
- NEN 6740:2006. Geotechniek - TGB 1990 - Basiseisen en belastingen.
- Deltares (2024). D-SHEET Piling User Manual, version 24.1, §34.2.2
  "CPT interpretation acc. NEN 6740".
- Standaardbestek 260 v3.0 (July 2025), hoofdstuk 31, §31-6.4.10.1 and tabel 31-6-5: Es = C·σ'v = α·qc.
- NA EC 7 richtlijnen beschoeiingen (March 2022): Tabel 3; p. 23 (ν); informative bijlage 4, Tabel 13.
- BGGG technical afternoon TA20 (6 March 2018): HS parameters from the CPT, p. 92–93.
- BGGG technical afternoon TA02 Zettingsberekeningen (9 June 2011): HS parameters for sand and clay, p. 83.
- BGGG technical afternoon TA16 Beschoeiingen en grondankers (30 April 2015): stiffness ratios and m, p. 75.
- PLAXIS 3D Material Models Manual 2024.1. Bentley Systems. Eq. [152]; p. 7, 68–69, 74–77, 110.
- NBN EN 1997-1 §9.5.2(3) eq. (9.1): K0 of overconsolidated soil.
- Sanglerat, G. (1972). The Penetrometer and Soil Exploration. Elsevier.
- PLAXIS 2D Material Models Manual (2025.1). Bentley Systems.
- Bentley Systems. KB0109063. How to define and edit a material via the command line.
- Bentley Systems. KB0109071. PLAXIS soil model numbers in the command line.
- Bentley Systems. KB0043470. Re-using materials from other projects in PLAXIS.
- Bentley Systems. KB0108936. Material parameter datasets for sheetpiles and beams.
- IMDC nv i.s.m. Bodemkundige Dienst van België vzw (2016). Opstellen van richtlijnen voor het meten van de infiltratiecapaciteit en het modelmatig onderbouwen voor de dimensionering van infiltratievoorzieningen. Report I/RA/11461/15.066/JSW, versie 9.0, 30/11/2016. Commissioned by Vlaamse Milieumaatschappij (VMM).
  - Tabel 2-44 (p. 149): Richtwaarden kh per Belgische textuurklasse (OVAM, 2002).
  - Tabel 2-45 (p. 150): Richtwaarden k per USDA textuurklasse (De Smedt, VUB, 2005).
  - Tabel 2-46 (p. 153): Ruwe inschatting infiltratiecapaciteit per grondsoort.
  - §5.2 (p. 335): Ontwerprichtlijnen infiltratievoorzieningen op basis van infiltratiecapaciteit.
- De Beer, E. (1971). Grondmechanica Deel I: Inleidende begrippen (9e herziene druk). Tabel 2-47: doorlatendheidscoëfficiënt k voor typische grondmonsters.
- Dupuit, J. (1863). Études théoriques et pratiques sur le mouvement des eaux.
- Thiem, G. (1906). Hydrologische Methoden.
- Bear, J. (1979). Hydraulics of Groundwater. McGraw-Hill.
- Terzaghi, K. & Peck, R.B. (1967). Soil Mechanics in Engineering Practice.
- Vesić, A.S. (1975). Bearing Capacity of Shallow Foundations. In
  Foundation Engineering Handbook (Winterkorn & Fang, eds.).
- Poulos, H.G. & Davis, E.H. (1974). Elastic Solutions for Soil and Rock Mechanics.
- Boussinesq, J. (1885). Application des potentiels à l'étude de l'équilibre et du mouvement des solides élastiques.
- EN 1997-1:2004+A1:2013. Eurocode 7: Geotechnical design — General rules.
- EN 1992-1-1. Eurocode 2: Design of concrete structures.
