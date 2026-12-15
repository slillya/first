# Dezeigner sources register

This file lists public sources for the engineering design assistant, one row per source, so collector agents can work through it row by row. It extends the table "Sources and what each one stands in for" and follows "Collector rules" in `docs/design-reviewer-plan.md`; rows that repeat a source named there add information to it.
Columns: Source; Where (URL or site); What it gives the project; Licence or terms as reported; Tier; Status; Notes (size, access route, traps).
The research behind this file used search-result snippets and memory only; no page was opened.
Rule: NOTHING here is confirmed (none of it verified) until the package that first uses a source opens the page, reads its terms and robots.txt, and changes the row's Status and Tier.
Nothing here is legal advice. Where a row has no URL, none was found.
Tags inside Notes, `[search]` and `[recall]`, carry the status of that single fact. The row Status is the weaker of the status of Where and of Licence or terms.
Rows marked "doubtful" or "conflict" keep both statements from the notes on purpose.

## Legend

- Tier `A`: collect in full by program (public domain or an open licence, and the host allows automated access). Open licences with a non-commercial clause are A only for non-commercial use, and the clause is stated in Notes.
- Tier `B`: free to read but copyrighted, or the terms bar automated collection. The owner reads or downloads by hand, the file stays on the private data drive, and the repository holds at most a citation and our own-words summary.
- Tier `C`: paid or licensed. Record the identifier and what it applies to as a pointer only.
- Tier `X`: do not collect (terms forbid it, or the licence forbids this use). Listed again under "Do not collect".
- Status `search`: reported by a search snippet, page not opened. Status `recall`: from memory, unconfirmed. Never write "verified" or "confirmed" as a status.

## 1. Laws and regulations (United States, European Union)

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| eCFR API | https://www.ecfr.gov/reader-aids/ecfr-developer-resources | Current and point-in-time CFR text, all 50 titles | US government work, no copyright; not the official legal edition (the annual CFR is) | A | search | No key. Built from GPO bulk XML [search]. Endpoints [recall]: /api/versioner/v1/titles.json, /full/{date}/title-N.xml?part=, /structure/{date}/title-N.json, /versions/title-N.json, /api/search/v1/results?query=, /api/admin/v1/agencies.json. Size [recall]: all titles a few GB of XML, one title tens to hundreds of MB. No quota seen; be gentle |
| govinfo bulk CFR | https://www.govinfo.gov/bulkdata/CFR/2025/ ; JSON listings /bulkdata/json/CFR/2021/title-29 | Annual CFR XML 1996 to present, by year, title, volume | US government works, public domain; GPO asks for attribution as courtesy [recall] | A | recall | Sanctioned bulk route. Hub https://www.govinfo.gov/developers and https://www.archives.gov/open/dataset-cfr.html [search]. Also Federal Register, US Code, Statutes at Large, bills [recall] |
| govinfo API | https://api.govinfo.gov | Same collections through an API | Public domain [recall] | A | recall | Needs a free api.data.gov key, rate limited per key [recall] |
| Federal Register API | https://www.federalregister.gov/developers/documentation/api/v1 | "Rule changed" alerts | Public domain [recall] | A | recall | No key [recall] |
| regulations.gov API | api.data.gov key | Rulemaking dockets | Public domain [recall] | A | recall | Needs a key |
| 16 CFR (CPSC is chapter II) | eCFR title 16 | Children's products, toys, small parts, labelling | As eCFR | A | recall | Part 1501 small parts, under 3, test cylinder of 1501.4 [search]. Cylinder inside diameter 1.25 in (31.7 mm), depth 1.00 in (25.4 mm) short side to 2.25 in (57.1 mm) long side, slanted end about 30 degrees [recall]. 1500.19 warning for ages 3 to under 6; small balls 3 to under 8; prominence 1500.121 [search]. Other parts [recall]: 1500.18 (ball under 1.75 in / 44.4 mm), 1500.48/.49 sharp points and edges under 8, 1500.50-.53 use and abuse, 1250 (ASTM F963), 1107, 1110, 1303 lead paint 0.009% (90 ppm), 1307 phthalates (eight, 0.1%), 1261 tip-over, 1262 magnets (flux index above 50 kG2mm2), 1263 button cells, 1219/1220 cribs, 1222 bassinets, 1260 window coverings, 1450 pool drains, 1610 and 1630-1633 flammability, 1210/1212 lighters, 1203 helmets, 1512 bicycles, 1513 bunk beds, 1500 FHSA, FTC 305 and 303. Lead 100 ppm for children's products is statutory, 15 USC 2057a [recall] |
| 49 CFR | eCFR title 49 | Hazmat shipping and vehicle rules | As eCFR | A | recall | Parts 171-180 PHMSA; 172.101 table; 173.185 lithium; 173.24/.27; 178 packaging specs. Part 571 FMVSS (571.108, 571.213, 571.218), 567 labels, 393 FMCSA [recall] |
| 14 CFR | eCFR title 14 | Aircraft and drone rules | As eCFR | A | recall | Parts 21, 23/25/27/29, 43, 91, 103, 107 small UAS, 48 registration, 89 Remote ID [recall] |
| 29 CFR (OSHA) | eCFR title 29 | Workplace machinery and exposure rules | As eCFR | A | recall | 1910.212 guarding, 1910.213 woodworking machinery, 1910.219, 1910.147 lockout, 1910.1000 Table Z-1, 1910.1200, 1910.1450, 1910.184 (rigging), part 1926 [recall] |
| 47 CFR (FCC) | eCFR title 47 | Radio and EMC authorisation | As eCFR | A | recall | Part 15 (B, C, E), Part 18, Part 2 (2.901 ff, 2.1033), Parts 22/24/27 [recall] |
| 21 CFR (FDA) | eCFR title 21 | Lasers, food contact, medical devices | As eCFR | A | recall | 1040.10/.11 lasers, 1002; 170-189 food (175-178); 110/117 GMP; 800-898 devices (801, 807, 812, 814, 820, 820.30 design controls, 860, 862-892); 1020 X-ray; 1030 microwave [recall] |
| 40 CFR (EPA) | eCFR title 40 | Formaldehyde, engines, VOC, refrigerants | As eCFR | A | recall | Part 770 (TSCA Title VI; CARB ATCM 93120 at 17 CCR 93120 is the state precursor), 1068 (1068.101 tampering), 86, 1051, 1054, 59, 82 [recall] |
| 10 CFR | eCFR title 10 | Appliance energy rules | As eCFR | A | recall | Parts 430, 431, 429 [recall] |
| Export controls (EAR, ITAR) | eCFR 15 CFR 730-774; 22 CFR 120-130 | Jurisdiction and licence screening | As eCFR | A | recall | 15 CFR 774 Supp. 1 CCL, 738, Supp. 4 order of review, 740; 22 CFR 121.1 USML [recall] |
| US statutes | not stated in notes | Parent laws of the above | Public domain [recall] | A | recall | 15 USC 1261 ff (FHSA), 2051 (CPSA), 1191 ff (Flammable Fabrics Act), 21 USC 360 ff [recall]. Host not named in notes |
| 2010 ADA Standards for Accessible Design | https://www.ada.gov/law-and-regs/design-standards/2010-stds/ ; https://www.access-board.gov/ada/ | Accessibility dimensions | US government text, public domain; Access Board guide free [recall] | A | recall | 28 CFR 36 Subpart D with 2004 ADAAG; some details point to ICC/ANSI A117.1 (paid) [recall] |
| CPSC business guidance library | https://www.cpsc.gov/guidancelibrary | Regulation citations, FAQs, test methods | Public domain; no bot policy found | A | search | Hundreds of pages [recall]. Small parts FAQ pages exist [search] |
| CPSC Regulatory Robot | business.cpsc.gov | Free question flow giving a report of basic requirements | Terms not seen | B | search | Interactive, no API known; use its logic as a model, do not scrape. Multi-lingual [search] |
| openFDA device classification | https://open.fda.gov/apis/device/classification ; https://api.fda.gov/device/classification.json | Device names, product codes, panels, class | Public domain [search, secondary source] | A | search | Monthly updates. Limits [search, secondary, check]: 240 per minute and 1,000 per day per IP without a key; 120,000 per day per key. 510(k), UDI, registration endpoints exist [search] |
| FDA product classification file | https://www.accessdata.fda.gov/premarket/ftparea/foiclass.zip | Bulk classification | Public domain [recall] | A | recall | |
| FCC equipment authorisation and KDB | https://www.fcc.gov/oet/ea ; https://apps.fcc.gov/oetcf/kdb | Grantee and ID lookups, guidance | Public domain [recall] | A | recall | Search returned nothing for FCC. Bulk dumps exist [recall] |
| BIS and DDTC export guidance | https://www.bis.gov ; https://www.pmddtc.state.gov | Order of review, commodity jurisdiction | Public domain [recall] | A | recall | |
| EUR-Lex | https://eur-lex.europa.eu ; reuse page https://eur-lex.europa.eu/content/help/data-reuse/reuse-contents-eurlex-details.html | EU legal acts | Free reuse under Commission Decision 2011/833/EU (12 Dec 2011), no reuse to deceive [search] | A | search | Only the Official Journal has legal effect [recall]. Direct fetch by CELEX, e.g. https://publications.europa.eu/resource/celex/32023R0988 with Accept headers, and ELI URIs [recall]. One act is KB to MB |
| EUR-Lex bulk data dump | same site | All acts in force (CELEX sector 3) per language | Same reuse terms | B | search | Needs an EU Login account, and collectors never log in, so the owner downloads by hand. Multi-GB per language [recall] |
| EU Cellar API and SPARQL | publications.europa.eu/webapi/rdf/sparql | Programmatic access to EU texts | Same reuse terms | A | search | Endpoint from a 2016 slide deck, may be dated, check [search]. Formex XML for OJ documents [search] |
| EU product-safety acts | EUR-Lex | General Product Safety Reg (EU) 2023/988 (from 13 Dec 2024); Machinery Reg (EU) 2023/1230 (from 20 Jan 2027, replaces 2006/42/EC); Toy Directive 2009/48/EC; LVD 2014/35/EU; EMC 2014/30/EU; RED 2014/53/EU | As EUR-Lex | A | recall | All numbers [recall]. A replacement toy regulation was in the legislative process in 2025, check status. RED delegated cybersecurity act applies Aug 2025 [recall] |
| EU chemicals and batteries acts | EUR-Lex | RoHS 2011/65/EU (+ 2015/863, four phthalates); REACH (EC) 1907/2006 (SVHC, Annex XVII); CLP (EC) 1272/2008; Batteries Reg (EU) 2023/1542 | As EUR-Lex | A | recall | All numbers [recall] |
| EU other acts | EUR-Lex | Pressure Equipment 2014/68/EU; MDR 2017/745; IVDR 2017/746; ATEX 2014/34/EU; Ecodesign (EU) 2024/1781; Packaging (EU) 2025/40; Cyber Resilience (EU) 2024/2847; Product Liability (EU) 2024/2853; Food Contact (EC) 1935/2004 | As EUR-Lex | A | recall | All numbers [recall] |
| EU Blue Guide 2022 | EUR-Lex, OJ C 247, 29.6.2022 | How EU product rules are applied | Free on EUR-Lex [recall] | A | recall | |

EU harmonised standards (EN) cited in OJ lists are paid CEN/CENELEC documents; see pack 3.

## 2. Government engineering standards and handbooks

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| DLA ASSIST Quick Search | https://quicksearch.dla.mil ; https://assist.dla.mil | MIL-STD, MIL-SPEC, FED-STD and federal specs (e.g. RR-W-410, FED-STD-H28 [recall]) | Public documents free; some controlled (padlock); homepage warns unauthorised access is barred under the Computer Fraud and Abuse Act [search] | B | search | Conflict with the plan: the `us-gov` row lists the DLA source as collected, but the notes found no bulk download or API and advise no scripted crawl until DLA's service desk allows it in writing. Hand download per document. Nightly updates [search]. Some third-party documents listed there may be copyrighted. About 100k+ documents [recall] |
| NASA Technical Standards System | https://standards.nasa.gov | NASA-STD-5001 factors of safety (rev B change 3, revalidated 2022-10-24) [search]; 5019 fracture control, 5020 threaded fastening, 6016 materials and processes [recall] | NASA content generally public domain [recall]; no bot policy found | A | search | PDFs at /sites/default/files/standards/NASA/... [search]; no API. Few hundred documents [recall]. Crawl gently |
| FAA Advisory Circulars | https://www.faa.gov/regulations_policies/advisory_circulars ; https://drs.faa.gov | AC 43.13-1B/2B repair methods and hardware | Public domain; no bot terms known [recall] | A | recall | AC 43.13-1B about 250 pages. DRS has a search UI [recall] |
| USACE Engineer Manuals | https://www.publications.usace.army.mil | EM series incl. EM 385-1-1 (hoisting, wire rope) | Public domain, distribution A on most [recall] | A | recall | Hundreds of PDFs |
| Unified Facilities Criteria | https://www.wbdg.org/dod/ufc | DoD building and structural design (UFC 3-310, 4-010) | Public release; WBDG (NIBS) site terms apply [recall] | A | recall | About 200 documents |
| FHWA bridge manuals | https://www.fhwa.dot.gov/bridge/ | Bridge inspection and design, hydraulic circulars | Public domain [recall] | A | recall | Dozens of PDFs |
| Bureau of Reclamation | https://www.usbr.gov/tsc/ ; https://www.usbr.gov/pmts/ | Design standards, Concrete Manual | Public domain [recall] | A | recall | Dozens of PDFs |
| NIST publications | https://nvlpubs.nist.gov ; https://www.nist.gov/standardsgov | Handbooks 44/130/133, technical notes, SIBR gateway | Public domain apart from marked third-party material [recall] | A | recall | OAI/API access via NIST pubs [recall]; thousands of items |
| DOE standards | https://www.standards.doe.gov ; energy.gov | DOE-STD-1090 Hoisting and Rigging, DOE handbooks | Public domain [recall] | A | recall | Dozens of PDFs |
| OSHA technical material | https://www.osha.gov/ | Technical Manual, interpretations, publications | Public domain [recall] | A | recall | No bulk API; enforcement data via enforcedata.dol.gov API with key (see pack 14). Thousands of pages |
| USDA Forest Products Laboratory Wood Handbook | https://www.fpl.fs.usda.gov ; https://research.fs.usda.gov/treesearch | FPL-GTR-282 (2021): density, MOE, MOR, shrinkage, adhesives | Public domain [recall] | A | recall | About 500 pages. Shrinkage figures [recall]: tangential about 5-10% green to oven dry, radial about 2-6%, longitudinal 0.1-0.2%. Also used by pack 10 |
| NASA technical reports server (NTRS) | https://ntrs.nasa.gov | NASA and NACA reports (also pack 5 and 6) | US government, public use | A | search | NTRS IDs in this file were seen in snippets; plan row `nasa` already covers the host |

## 3. Standards that are free to read but copyrighted, and paid standards (pointers)

All free-to-read sites below are read-only viewers or registration downloads. A radar stores only citation metadata, never text.

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| ICC codes viewer | https://codes.iccsafe.org | Free read-only International Codes, one section at a time, copy/paste/print disabled [search] | ICC terms of use reserve all rights, bar resale and commercial use; website user agreement rev. 2023-01-03 [search] | X | search | Automated collection forbidden |
| NFPA free access | https://www.nfpa.org/freeaccess | Read-only current editions, account needed, no download or print [search] | View-only terms; older or archived pages, check current [search] | X | search | |
| ASTM Reading Room | https://www.astm.org/products-services/reading-room | Read-only selected standards, e.g. toy standard F963 [recall] | Download and copying forbidden; terms bar scraping [recall] | X | recall | |
| ANSI IBR Portal | https://ibr.ansi.org | Read-only standards incorporated by reference into federal rules | Reproduction forbidden [recall] | X | recall | |
| UL Standards | https://www.shopulstandards.com ; ulse.org | Free view-only for a limited set | Forbidden [recall] | X | recall | |
| ASHRAE read-only | https://www.ashrae.org | Read-only preview of 62.1, 90.1 and others | Download forbidden [recall] | X | recall | |
| ISO Online Browsing Platform | https://www.iso.org/obp | Previews of terms, definitions, foreword; a few free standards | Forbidden; OBP terms page exists [search] | X | search | |
| IEC and Electropedia | https://www.iec.ch | Electropedia terms free; webstore previews | Forbidden for standards text [recall] | X | recall | |
| AISC specifications | https://www.aisc.org/specifications | AISC 360 and 341 free PDFs, registration may be asked | Personal use; redistribution and bulk copying not authorised [recall] | B | recall | Check terms before ingesting |
| JEDEC | https://www.jedec.org/standards-documents | Most standards free after registration | Personal-use licence; automated bulk download not permitted per site terms [recall] | B | recall | |
| IEEE GET Program | https://ieeexplore.ieee.org/browse/standards/get-program | Selected standards free with registration, after a delay | Personal use; automated collection forbidden [recall] | B | recall | |
| ASCE 7 hazard tool | https://asce7hazardtool.online | Wind, seismic, snow loads by site | Site terms; lookups only [recall] | B | recall | |
| Paid, no general free access | ASME, AWS, ACI, AASHTO, SAE, IPC, ISO, IEC, CEN/CENELEC | Pointer only: identifier and edition, e.g. "see ASME B30.20" | Paid, individually licensed [recall] | C | recall | At most incorporated-by-reference read-only views |
| Paid standards named elsewhere | ASTM D4169; ISO 281; ISO 898-1; SAE J429; SAE J517; ISO 6753; ISO 8405; DIN 16750; IEC 60825-1; UL 4200A; ISO 13485; ANSI A208.1/A208.2; ANSI/KCMA A161.1; BIFMA X5.5; AWI Architectural Woodwork Standards; ASME B31.3, B31.1, BPVC, B30.x; AIAG APQP/PPAP and AIAG-VDA FMEA | Pointers, each tied to its use in the packs below | Paid [recall] | C | recall | Record identifier and edition only |

Legal position on standards incorporated by reference, kept as reference not as sources:
- Georgia v. Public.Resource.Org, decided 27 April 2020, 5-4: annotations to Georgia's official code cannot be copyrighted; it did not address private-body standards [search].
- ASTM v. Public.Resource.Org, D.C. Cir. No. 22-7063, 12 September 2023, 82 F.4th 1262: noncommercial posting of standards incorporated into law was fair use; on remand 184 standards fair use, 32 not, one in part [search]. A circuit holding on noncommercial dissemination; later review not checked. A commercial radar should not rely on it to copy text.
- EU Court of Justice, C-588/21 P, 5 March 2024: harmonised standards are part of EU law and must be freely accessible [recall]. 1 CFR 51 "reasonably available" and Veeck v. SBCCI (5th Cir. en banc, 2002) [recall].

## 4. Shipping and packaging

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| PHMSA hazmat pages | https://www.phmsa.dot.gov/hazmat | Guidance, FAQs, special permits, interpretation letters | Public domain [recall] | A | recall | Companion to 49 CFR in pack 1 |
| UN Model Regulations and Manual of Tests and Criteria | https://unece.org/transport/dangerous-goods | Orange Book; Manual Part III section 38.3 lithium battery tests | UN copyright; PDFs freely downloadable [recall] | B | recall | Check publication terms before redistribution. Search did not return 38.3 content [search gap] |
| USPS Publication 52 | https://pe.usps.com/text/pub52/ ; archive pe.usps.com/PUB52_Archive | Hazardous, restricted and perishable mail; lithium rules | Non-codified but binding [search]; USPS terms of use apply to automated access [search] | B | search | Lithium rules revised 2012, 2015, 2017 (effective 1 Jan 2018), Nov 2025 (adds Packaging Instruction 9D) [search] |
| ICAO Technical Instructions and IATA DGR | not stated in notes | Air dangerous goods rules | Paid [recall] | C | recall | |
| IATA lithium battery guidance | not stated in notes | Free guidance document | Free download [recall] | B | recall | |
| Carrier packaging and size pages | UPS, FedEx, DHL, USPS sites | Size and weight limits | Public HTML/PDF, copyrighted [recall] | B | recall | Limits [recall, check yearly]: UPS and FedEx 150 lb, 165 in length plus girth; USPS 70 lb, 130 in combined. Dimensional weight: cubic inches / 139 domestic; USPS over 1 cubic foot divisor 166. Store as dated citations |
| ISTA procedures | https://ista.org | Test procedures 3A, 6-Amazon | Download after registration, not checked; public parts are summaries [recall] | B | recall | |
| ASTM D4169 | not stated in notes | Distribution cycles | Paid | C | recall | |
| ISPM 15 | https://www.ippc.int ; USDA APHIS pages | Wood packaging marking | ISPM 15 text free [recall] | A | recall | Marking HT/MB, country code, producer code. Excludes plywood, OSB and similar processed wood [recall] |

## 5. Simulation: benchmarks with published targets, closed-form references, credibility frameworks, open solvers

### Benchmarks with published answer keys

The NAFEMS documents holding the reference answers are paid (Tier C pointers: cite the NAFEMS number with every key). The values below are repeated in open vendor and solver docs.

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| NAFEMS benchmark documents | not stated in notes | Original references for LE1, LE10, T3 and others | Paid [search] | C | search | Pointer only |
| LE1 elliptic membrane (plane stress) | https://abaqus-docs.mit.edu/2017/English/SIMACAEBMKRefMap/simabmk-c-le1.htm ; https://help.altair.com/hwsolvers/os/topics/solvers/os/nafems_test_problem_le1_r.htm | Edge stress target | Vendor docs, free to read, copyrighted | B | search | sigma_yy at D = 92.7 MPa (10 MPa outward pressure, E=210 GPa, nu=0.3). Abaqus CPS8 fine 92.81; OptiStruct Quad8 fine 91.48, Tet10 95.28 [search] |
| LE10 thick plate under pressure | https://abaqus-docs.mit.edu/2017/English/SIMACAEBMKRefMap/simabmk-c-le10.htm ; https://www.simscale.com/docs/validation-cases/thick-plate-under-pressure/ | 3D solid, elliptical plate | Free to read, copyrighted | B | search | sigma_yy at D = -5.38 MPa (magnitude 5.38). SimScale Code_Aster best case within 0.6%; COMSOL -5.57 [search] |
| T3 transient conduction (thermal shock) | https://mooseframework.inl.gov/modules/heat_transfer/nafems_t3_verif.html ; Abaqus simabmk-c-t3 | 1D transient target | MOOSE LGPL-2.1 [recall]; docs open | A | search | T = 36.60 C at x=0.08 m, t=32 s. MOOSE fine mesh within about 2%, coarse low-order about 10% [search] |
| LE11 thermal stress | Abaqus, Altair, Ansys verification manuals | Cylinder or sphere thermal stress | Vendor docs | B | recall | Value not seen in snippets; sigma_yy about -105 MPa at the inner surface [recall] |
| T1, T2, T4 conduction | Abaqus bmk ch04s03; Altair OS-V | Steady 2D, 1D with convection, transient 2D | Vendor docs | B | recall | T1 target about 18.3 C at point; T4 not seen [recall] |
| FV series (free vibration) | Abaqus, Altair, Code_Aster manuals | Modal targets (FV32 cantilever, FV52 pin-ended cross) | Vendor docs | B | recall | FV52 first frequency about 44.6 Hz [recall]; others not seen |
| Code_Aster validation cases | https://www-mdp.eng.cam.ac.uk/web/CD/engapps/aster_docs/VDocs-HTML/V203502a/V203502a.pdf.html | V203502a, V303101d, V601302a, SSLS101, SDLS502 with analytic or NAFEMS references | Docs open | A | search | SSLS101 uses Timoshenko plate theory; SDLS502 cites NAFEMS modal; no official LE10 hit [search]. Licence conflict: code is GPL-2+ here, GPL-3 in the solver table below |
| Ansys VM verification | https://ansyshelp.ansys.com/public/views/secured/corp/v261/en/ans_vm/Hlp_V_vmfebstale1.html | LE1 and others | Free to read | B | search | SHELL181 SYY 93.026 at C (ratio 1.004) [search] |
| CalculiX test suite | https://www.dhondt.de | Several hundred .inp with .dat.ref | GPL-2+ [recall] | A | recall | Self-referencing regression, not independent answers [recall] |
| Elmer, FEniCS, deal.II, MFEM, FreeFEM, OpenRadioss test sets | project sites | Fem/tests, Models Manual, demos, step-N, examples, QA | Open licences (GPL, LGPL, BSD, Apache) [recall] | A | recall | Many have analytic comparisons; no NAFEMS values seen. No CalculiX or Elmer NAFEMS result found in search |
| MOOSE verification pages | https://mooseframework.inl.gov (heat_transfer module) | Reproduces T3 and others | LGPL-2.1 | A | search | |

### Closed-form references

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| NASA TN 2566 | https://ntrs.nasa.gov/archive/nasa/casi.ntrs.nasa.gov/19930092153.pdf | Stress concentration (holes, notches, fillets) | US government, public use | A | search | The hit was labelled; check it is the right report |
| NASA Astronautic Structures Manual TM X-73306 | https://ntrs.nasa.gov/api/citations/19760071126/downloads/19760071126.pdf | Structures formulas | US government, public use | A | search | Hit labelled; check the match |
| NASA SP-8007, NASA TN D-series, NACA reports | NTRS | Shell buckling and more | Public domain [recall] | A | recall | |
| NASA SP-160 (Leissa, Vibration of Plates) | NTRS | Plate natural frequencies | Public domain [recall] | A | recall | |
| Timoshenko 1925 bimetal strip paper (J. Opt. Soc. Am.) | not stated in notes | Bimetal curvature formula | Public domain in US [recall] | A | recall | |
| MIT OCW 2.001 and 2.002 | https://ocw.mit.edu | Open worked mechanics | CC BY-NC-SA [recall] | A | recall | Non-commercial only |
| Wikipedia formula pages | https://www.wikipedia.org | Kirsch (Kt=3), Lame, Hertz, beams, plates, buckling | CC BY-SA | A | recall | Plan row `wikipedia` covers the host |
| Textbooks: Timoshenko, Roark, Young, Peterson, Timoshenko and Woinowsky-Krieger, Carslaw and Jaeger, Blevins | not stated in notes | Standard formula sources | Copyrighted | C | recall | Pointers only. Plan: about 60 cases as unit tests with a cited source |
| Incropera-style tables, NIST/NBS tables | university sites | Heat conduction, fins | Mixed [recall] | B | recall | erf solution for semi-infinite solid |

### Credibility frameworks

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| NASA-STD-7009B (approved 2024-03-05, supersedes 7009A) | https://standards.nasa.gov/sites/default/files/standards/NASA/B/1/NASA-STD-7009B-Final-3-5-2024.pdf | Credibility of models and simulations | Free; US government work | A | search | |
| NASA-HDBK-7009B | https://standards.nasa.gov/system/files/tmp/NASA-HDBK-7009B_Final%2002-03-2026.pdf | Handbook, adds AI-model guidance | Free | A | search | Draft marked in the hit |
| Credibility Assessment Scale papers | https://ntrs.nasa.gov/api/citations/20090005963/downloads/20090005963.pdf ; 20080015742 | Eight factors scale | Free | A | search | Eight factors [search]; factor names [recall]: verification, validation, input pedigree, results uncertainty, results robustness, use history, M&S management, people qualifications |
| ASME V&V 10, 20, 40 | https://asme.org/about-asme/standards/verification-validation-uncertainty | Solid mechanics, CFD/heat transfer, risk-informed credibility (medical devices) | Paid; VVUQ 1 terminology free [search] | C | search | V&V 40 adds the model-risk matrix (influence x consequence) |
| Sandia (Oberkampf and Roy; SAND2007-5948), LANL V&V guidance | OSTI | V&V guidance | Usually free on OSTI [recall] | A | recall | Not found by search |
| AIAA G-077 | not stated in notes | V&V guide | Paid [recall] | C | recall | |

### Answer-key-free test methods (literature pointers)

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Chen et al., Metamorphic Testing: A Review, ACM CSUR 2018 | not stated in notes | Metamorphic testing | Copyrighted | C | recall | Citation only |
| Hypothesis documentation (MacIver) | not stated in notes | Property-based testing | Open [recall] | A | recall | |
| Roache 2002 (J. Fluids Eng.); Salari and Knupp SAND2000-1444 | OSTI | Method of manufactured solutions | SAND report free on OSTI [recall] | A | recall | Roache is a journal paper (C pointer) |
| Oberkampf and Roy 2010; Roache 1994; Celik et al. 2008 | not stated in notes | Convergence order, Richardson extrapolation, GCI | Copyrighted | C | recall | GCI safety factor 1.25 for 3 grids [recall] |

### Open solvers and meshers

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| CalculiX (ccx, cgx) | via Homebrew tap costerwi/homebrew-calculix | Statics, modal, buckling, heat, thermal-stress, contact | GPL-2+ | A | search | `brew install costerwi/homebrew-calculix/calculix-ccx`, tested on M2; cgx needs XQuartz [search]. WASM none known [recall] |
| Gmsh | pip gmsh, brew, conda | Mesher | GPL-2+ (exception) [recall] | A | recall | Osx-arm64; no official WASM known |
| FEniCSx / DOLFINx | conda-forge | Arbitrary PDEs | LGPL-3 | A | search | osx-arm64 builds 0.10.0 and 0.11.0 listed; some solver-hang reports; avoid osx-64 under Rosetta [search] |
| Elmer | project site | Structural, heat, coupled, modal | GPL-2+ [recall] | A | recall | Search did not cover it |
| Code_Aster | project site | Statics, dynamics, contact, thermal-mechanical | GPL-3 [recall] | A | recall | Conflict: GPL-2+ in the benchmark table above. Docker route; no native brew [recall] |
| MOOSE | conda | Thermo-mechanics, contact, heat | LGPL-2.1 [recall] | A | recall | macOS arm64 supported [recall] |
| OpenFOAM | Docker or Foundation/ESI builds | CFD | GPL-3 [recall] | A | recall | |
| FreeFEM | brew cask or installer | Elasticity, heat | LGPL [recall] | A | recall | |
| MFEM | brew, spack, conda | High-order FE | BSD-3 [recall] | A | recall | Emscripten builds in community, unconfirmed |
| deal.II | brew, conda | General FE | LGPL-2.1+ [recall] | A | recall | |
| Netgen/NGSolve | pip | Mesher plus FE | LGPL [recall] | A | recall | macOS arm64 wheels [recall] |
| TetGen | source build | Tet mesher | AGPL, commercial otherwise [recall] | B | recall | Redistribution terms matter |

The search did not cover MFEM, deal.II, Elmer or WASM builds.

## 6. Experimental and materials data

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| MIL-HDBK-5J / MMPDS-01 (2003) | https://everyspec.com/MIL-HDBK/MIL-HDBK-0001-0099/MIL_HDBK_5J_139/ | Metal allowables (Fty, Ftu, E, fatigue) | US government, free; current MMPDS paid [search] | B | search | About 70 MB PDF [search]. EverySpec is a third-party mirror; its terms were not seen, so hand download |
| MMPDS (current) | not stated in notes | Current allowables | Paid | C | search | Pointer |
| MIL-HDBK-17 (composites) | https://everyspec.com/MIL-HDBK/MIL-HDBK-0001-0099/ | Composite properties | Free to download [search] | B | search | A and B versions on EverySpec; mirror terms not seen |
| NIST AM-Bench 2022 and 2025 | https://www.nist.gov/ambench | AM thermal, residual stress, microstructure, mechanical measurements | NIST open data [search] | A | search | Blind challenge, 85 submissions in 2025 [search]; many datasets |
| Sandia Fracture Challenge 3 (AM 316L) | https://www.sandia.gov/raiice/2025/11/13/the-third-sandia-fracture-challenge/ ; OSTI 1468320, 1640719 | Ductile failure data | Access varies | B | search | Shared via Drive or transfer; raw CT about 470 GB on request [search] |
| NIST Materials Data Repository, NIST Materials Measurement Lab | nist.gov | Materials data | US government, public domain [recall] | A | recall | |
| OSTI | osti.gov | Reports | US government [recall] | A | recall | |
| Fatigue data: NASA/ASTM S-N tables, NIMS MatNavi, Mendeley and Zenodo 3D-print coupon sets | search per dataset | Fatigue life | Mixed [recall] | B | recall | Plan row `datasets` includes Zenodo search |
| NIST smart manufacturing datasets, AM metrology testbed | nist.gov | Manufacturing and AM measurement | US government, public domain [recall] | A | recall | |

The USDA FPL Wood Handbook (wood properties) is in pack 2. Materials property hand-checks for the assistant are listed in pack 15.

## 7. Geometry kernels and libraries

### Exact solids (B-rep)

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| OpenCascade (OCCT) | https://dev.opencascade.org | Industrial B-rep kernel | LGPL-2.1 with exception [search] | A | search | WASM via bindings. 7.9 lists STEP GD&T work [search]. PMI in XCAF (XCAFDoc_DimTolTool); tolerance values misread from NX/NIST AP242 files in 7.9; writer exports semantic PMI only; presentation PMI needs commercial PMIVis [search] |
| opencascade.js | https://github.com/donalffons/opencascade.js ; https://ocjs.org | OCCT in JS/WASM | LGPL (LGPL-2.1 per a third-party notice) [search] | A | search | Widely used, slow-moving [search] |
| replicad and replicad-opencascadejs | https://github.com/sgenoud/replicad | TypeScript CAD on OCCT | Replicad licence not checked; the opencascadejs build listed MIT on jsDelivr, OCCT inside stays LGPL [search] | A | search | Browser and Node |
| occt-wasm | https://github.com/andymai/occt-wasm | OCCT V8 to WASM with TS API | Not seen | B | search | Young; licence must be read first |
| occt-import-js | https://github.com/kovacsv/occt-import-js | Read-only STEP/IGES/BREP to mesh | LGPL-2.1 [recall] | A | recall | Browser and Node |
| Chili3d | https://github.com/xiangechen/chili3d | OCCT browser CAD app | AGPL-3.0 [recall] | B | search | Listed in search; licence from recall. Copyleft: reference only |
| brepkit (brepkit-io) | https://docs.rs/crate/brepkit-io/3.0.0 | Rust B-rep with WASM and 3MF io | Not seen | B | search | Young, unproven |
| Truck | https://github.com/ricosjp/truck | Rust B-rep | Apache-2.0 [recall] | A | recall | Immature; no robust booleans on complex parts; STEP partial [recall] |
| Fornjot | https://github.com/hannobraun/fornjot | Rust B-rep | 0BSD [recall] | A | recall | Experimental |
| SolveSpace | https://github.com/solvespace/solvespace | NURBS booleans, 2D solver | GPL-3.0 [recall] | B | recall | Boolean robustness limited; GPL is a barrier; WASM ports exist [recall] |
| CGAL | https://www.cgal.org | Exact Nef polyhedra, meshes only | GPL-3 or commercial (LGPL for some packages) [recall] | B | recall | No NURBS; WASM heavy |
| Parasolid, ACIS, CGM, C3D | plm.sw.siemens.com; Spatial/Dassault; c3dlabs.com | Commercial kernels | Commercial, per-seat or OEM [recall] | C | recall | C3D vendor is Russian-origin, sanctions and compliance check [recall] |
| Parasolid XT format reference | Siemens | Documented .x_t format | Availability and terms of the PDF not checked [search] | C | search | No open reader found in search. Commercial readers: HOOPS Exchange [search] |
| Onshape translation API | Onshape REST docs | Parasolid/STEP/glTF/STL conversion bridge | Free plan documents are public, not for commercial use [recall]; policy updated 2025-10-10 [search] | B | search | Low-volume only: about 2,500 calls per user per year on Free/Standard [search, garbled table, check]; 429 throttling with Retry-After [search] |
| NIST AP242 / CAx-IF files for PMI checks | see pack 8 | Reference files for PMI reading | See pack 8 | A | search | |

### Triangle meshes

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Manifold | https://github.com/elalish/manifold | Guaranteed-manifold booleans, fast; npm manifold-3d 3.5.x | Apache-2.0 [recall] | A | search | JS/WASM, Python, Rust; 3MF export module, recommends 3MF over STL; levelSet() meshes an SDF [recall] |
| CGAL Polygon Mesh Processing | https://www.cgal.org | Exact booleans and repair | GPL or commercial [recall] | B | recall | C++ only, WASM heavy |
| libigl | https://libigl.github.io | Geometry processing | MPL-2.0 [recall] | A | recall | Header-only C++; repair modest |
| MeshLib | https://github.com/MeshInspector/MeshLib | Repair, booleans | Custom: free non-commercial, paid commercial [recall] | B | recall | C++/Python/C#; WASM in its viewer [recall] |
| OpenMesh, PMP-library | not stated in notes | Mesh libraries | Not given | B | recall | Licences not given in notes |
| Open3D, trimesh | not stated in notes | Python mesh tools | MIT [recall] | A | recall | |
| meshoptimizer, three-mesh-bvh | not stated in notes | JS mesh and BVH | MIT [recall] | A | recall | |
| lib3mf; JS 3MF via fflate + XML or three.js 3MFLoader | not stated in notes | 3MF io | lib3mf BSD-2 [recall] | A | recall | WASM builds exist [recall] |

### Implicit fields, voxels, subdivision

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| libfive | https://github.com/libfive/libfive | Implicit modelling, manifold dual contouring | Core, stdlib, Python bindings MPL-2.0; Guile bindings and Studio GPL [search] | A | search | C++/C API. Interval arithmetic gives certified empty/full cells [recall] |
| Fidget | https://github.com/mkeeter/fidget | Rust implicit engine, MDC, fidget-wgpu | MPL-2.0 [search] | A | search | Far less tested than libfive [search]; WASM [recall] |
| OpenVDB / NanoVDB | https://www.openvdb.org | Sparse grids, level sets | MPL-2.0 [recall] | A | recall | NanoVDB GPU read-only; no browser build known; search found nothing |
| ImplicitCAD | not stated in notes | Haskell implicit CAD | AGPL-3 [recall] | B | recall | |
| Curv | not stated in notes | GPU SDF language | Apache-2.0 [recall] | A | recall | Low activity |
| isosurface, surface-nets (mikolalysenko) | npm | JS isosurface meshing | MIT [recall] | A | recall | |
| Voxel FE: top3d/topopt, ParOSol, ToPy | not stated in notes | Voxel topology optimisation | top3d MIT [recall] | A | recall | No mature browser voxel FE found |
| Scan tooling: Open3D TSDF, VTK, ITK | not stated in notes | Scan data | MIT, BSD, Apache [recall] | A | recall | |
| OpenSubdiv | https://github.com/PixarAnimationStudios/OpenSubdiv | Subdivision limit surfaces | Apache-style, to be renamed in 3.7.0 [search] | A | search | npm port @nasedkinpv/opensubdiv-wasm under TOST-1.0 (modified Apache) [search] |
| opennurbs | not stated in notes | Subdivision to NURBS conversion (Rhino) | MIT [search/recall] | A | search | |
| Peters, Patching Catmull-Clark Meshes | not stated in notes | Subdivision to patches theory | Copyrighted | C | search | Citation only |

### Reconstruction from meshes and drawings

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Efficient RANSAC / CGAL Shape_detection; PCL; Open3D | not stated in notes | Plane, cylinder detection | CGAL GPL; PCL BSD; Open3D MIT [recall] | A | recall | |
| Point2CAD (CVPR 2024) | https://github.com/prs-eth/point2cad | Point cloud to CAD surfaces | CC-BY-NC 4.0, personal and research only [search] | B | search | Uses ParSeNet/HPNet |
| ComplexGen (SIGGRAPH 2022) | https://github.com/guohaoxiang/ComplexGen | Chain complex prediction | Not checked (MIT [recall]) | B | search | |
| ParSeNet | https://github.com/Hippogriff/parsenet-codebase | Segmentation | Not checked | B | search | |
| Instant Meshes, QuadriFlow | not stated in notes | Quad remeshing | BSD-3, MIT [recall] | A | recall | |
| Drawing2CAD | https://github.com/lllssc/Drawing2CAD | Drawings to CAD, dataset CAD-VGDrawing (150k+ models) | Not seen | B | search | |
| Ortho2CAD (arXiv 2607.08891) | arxiv.org | VLMs make CadQuery from orthographic drawings; pythonOCC drawing generator | Not seen | B | search | |
| CAD2Program (arXiv 2412.11892) | arxiv.org | VLM emits parametric Python from drawings | Not seen | B | search | |
| PlankAssembly (arXiv 2308.05744) | arxiv.org | Three-view seq2seq | Code status not checked | B | search | |
| CReFT-CAD / TriView2CAD | not stated in notes | 200k synthetic plus 3k real projections | Not seen | B | search | |
| Photo2CAD | not stated in notes | OpenCV notebooks | Not seen | B | search | |
| PaddleOCR, Tesseract, eDOCr / eDOCr2 | not stated in notes | Drawing OCR (dimensions, GD&T) | Apache-2.0, Apache-2.0, MIT [recall] | A | recall | Licences not searched |

## 8. CAD datasets and labelled manufacturing data

Personal non-commercial use is allowed for those with research terms; product use needs separate permission or other data. The plan makes research datasets opt-in. Sizes are [recall] unless tagged.

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| ABC | NYU/Northwestern release | About 1M B-rep models; STEP, Parasolid, meshes, features | Non-commercial research terms [recall] | B | recall | Tens to hundreds of GB; STEP about 100 GB+ [recall] |
| Fusion 360 Gallery reconstruction | Autodesk release | 8,625 sequences (JSON, STEP, SMT, OBJ); preprocessed 41 MB [search] | Noncommercial research licence like ImageNet [search] | B | search | Full few GB [recall] |
| Fusion 360 Gallery segmentation | Autodesk release | 35,680 parts; extended 42,912 STEP, 483 MB [search] | Same [search] | B | search | About 0.5-3 GB [recall] |
| Fusion 360 Gallery assembly (JoinABLe) | Autodesk release | About 154k parts in 32k assemblies [recall] | Noncommercial research [search] | B | search | Tens of GB [recall] |
| DeepCAD | project page | About 179k sketch-extrude models, JSON | MIT code; data from Onshape public documents, check terms [recall] | B | recall | About 1-2 GB JSON |
| Text2CAD annotations | project page | About 660k descriptions over DeepCAD [search] | Code CC-BY-NC [recall]; licence check | B | search | Small |
| Omni-CAD, CAD-SIGNet, CADmium data | project pages | Sequential CAD data | Check each | B | search | Small to mid |
| Text-to-CadQuery data | repo ricemonster/IEEE-T-ASE | 170,000 CadQuery programs [search] | Not seen | B | search | arXiv 2505.06507 |
| CAD-Recode dataset | project page | 1M CadQuery programs [search] | Not checked (CC-BY-NC [recall]) | B | search | |
| AutoMate | project page | About 255k parts, 92k assemblies with mates (Onshape) | Non-commercial research [recall] | B | recall | Tens of GB |
| SketchGraphs | project page | 15M sketches | MIT code; data from Onshape, check [recall] | B | recall | Tens of GB |
| MFCAD / MFCAD++ | https://pure.qub.ac.uk/en/datasets/mfcad-dataset-dataset-for-paper-hierarchical-cadnet-learning-from/ | Machining feature labels per face; MFCAD 16 classes; ++ about 59,655 models, 3-10 features, STEP + HDF5 [search] | Conflict: "not seen, check" in one note, CC BY 4.0 [recall] in another | A | search | About 59.7k models; few GB [recall]. Plan row `datasets` lists it |
| HybridCAD / HybridCAD++ | https://zenodo.org/records/14043179 ; https://data.mendeley.com/datasets/m966nfzrhc | Hybrid additive-subtractive feature recognition: 29 classes, 8,938 models; ++ 36 classes, over 161k [search] | Check | B | search | |
| BenDFM | https://arxiv.org/abs/2603.13102 | Sheet-metal bend feasibility (collision, unfolding overlap); JSON labels, STEP; 14,000 + 6,000 parts [search] | Check | B | search | 20k parts. Only public DFM benchmark with rule-style labels found |
| CNCGEN | https://arxiv.org/pdf/2609.39738 | Process planning, toolpath from B-rep | Check | B | search | Labels and size unknown |
| MFInstSeg, CADNET | project pages | Feature or instance segmentation | MIT/CC mostly [recall] | B | recall | |
| Thingi10K | project page | 10,000 STL meshes | Per-model Creative Commons, mixed incl. NC [recall] | B | recall | About 5 GB [recall]. Plan row `datasets` lists it |
| Objaverse / Objaverse-XL | project page | Meshes | Per-object CC [recall] | B | recall | Huge; filtered subsets only |
| NIST MBE PMI test cases | NIST download page [search] | Dozens of STEP AP242 files with PMI and PDF drawings | US government work, public domain [recall] | A | search | Under 1 GB [recall] |
| CAx-IF test files | CAx-IF site | STEP AP203/214/242 round-trip models | Publicly downloadable; terms not checked [recall] | B | recall | Under 1 GB [recall] |
| MFGNet-Gear | search hit | 24,000 gear meshes [search] | Not seen | B | search | Print/moulding defect data: only a student-project print defect set (TUM) found [search] |
| FabWave (NIMBLE) | not stated in notes | Part geometries | Not given | B | recall | |
| NIST/CMU Design Repository | https://designrepository.nist.gov (doubtful: the notes themselves marked this URL with a question mark) | Design repository | Public domain [recall] | A | recall | |

Moulded parts with tooling data: none found. Plan: generate tooling labels synthetically from the undercut algorithm in pack 11. No public DFM benchmark with rule-based pass/fail labels was found beyond BenDFM; write own rule cases from handbooks.

## 9. Cutting and CNC routing

### Cutting data and worked references

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Machinery's Handbook | not stated in notes | Cutting formulas | Paid | C | recall | Pointer |
| Altintas, Manufacturing Automation | not stated in notes | Cutting mechanics, chatter | Paid book | C | recall | Pointer; stability lobes optional |
| Sandvik Coromant, Kennametal, Harvey, Iscar guides | vendor sites | Metal cutting theory, formulas, tables | Copyrighted, publicly readable [recall] | B | recall | Sandvik "Metal cutting theory" handbook [recall]. Harvey Tool and Helical Solutions calculators [recall] |
| MIT OCW 2.008 | https://ocw.mit.edu | Course notes (cross-listed in pack 12) | CC BY-NC-SA [recall] | A | recall | Non-commercial only |
| Wikipedia "Speeds and feeds" | wikipedia.org | Formulas | CC BY-SA | A | recall | |
| Engineers Edge, efunda | not stated in notes | Calculation pages | Not given | B | recall | |
| Freud CNC router bit feed and speed PDF | https://www.freudtools.com/public/assets/freud/downloadables/freudtools-router-bit-feed-and-speed-for-cnc-20170822.pdf | Chip loads by material and diameter | Copyrighted, publicly readable; no robot permission seen | B | search | Chip loads assume depth <= diameter; reduce 25% at 2D depth, 50% at 3D [search]. Facts and citation only; ask permission before bulk use |
| Spektra / Tools Today compression and 3D charts | https://cdn.shopify.com/s/files/1/1558/5651/files/Solid-Carbide-Spektra-Compression-Spirals-v25.pdf ; ...ZrN-3D-Profiling-Feed-Chip-Load-Chart-v9.pdf | Chip-load charts | Same as above | B | search | Snippet values, check: 1/4" ball nose wood/MDF about 0.007-0.009 in/tooth at 18,000 rpm; 1/8" about 0.0015-0.0025; aluminium 1/16-1/8" about 0.0004-0.0006 in/tooth [search] |
| Tools Today feeds and speeds guide | https://toolstoday.com/learn/understanding-cnc-feeds-and-speeds | Explanation | Copyrighted | B | search | Rule of thumb [search, one guide]: chip about 4% of diameter for soft or melting materials (aluminium, MDF), about 2% for hardwood and acrylic |
| Woodweb chip load article | https://woodweb.com/knowledge_base/Chip_Load_and_Tool_Diameter.html | Forum-grade chip-load guidance | Not seen | B | search | |
| Fab Academy and lab ShopBot/Techno feed PDFs | fabacademy.org, bklevence.github.io, UMass FabLab | Student and lab feed data | Student and lab documents, check licence | B | search | |
| Onsrud, Amana Tool, Whiteside, CMT, Harvey Tool, Kennametal and Sandvik tables | vendor sites | Chip loads, aluminium and plastics | Copyrighted [recall] | B | recall | |
| FPL research papers on machining power | FPL Research Papers | Specific cutting energy of wood | US government, public domain [recall] | A | recall | kc values for wood in [recall] ranges: softwoods practical milling 15-40 N/mm^2, hardwoods 25-60, MDF/particleboard 20-50, plywood 25-50, plastics 20-100; aluminium kc1 about 700-900 N/mm^2 at h=1 mm. Approximate, +/-30% |
| Wood cutting force literature (Kivimaa 1950, Franz 1958, Woxen, Axelsson) | journals | Wood cutting forces | Publisher copyright [recall] | C | recall | Citation only |
| Spindle datasheets (HSD, Teknomotor, suppliers); Mach3 and Huanyang VFD manuals | vendor sites | Power and torque versus speed | Copyrighted [recall] | B | recall | Collet limits [recall]: ER11 7 mm, ER16 10 mm, ER20 13 mm, ER25 16 mm, ER32 20 mm, ER40 26 mm. Torque curve is spindle specific, read the user's own datasheet |

Two worked examples in the research notes (aluminium 6061 slot and MDF slot) are self-derived test vectors, not external sources; no public worked example was found.

### Open CAM software, controllers, G-code references

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| FreeCAD CAM (Path) | freecad.org | 2D profile, pocket, drill, adaptive, 3D surface, post processors | LGPL-2.1+ [recall] | A | recall | Python/C++; no browser |
| OpenCAMLib (OCL) | not stated in notes | Drop-cutter 3D toolpaths | LGPL-2.1, some GPL [recall] | A | recall | WASM possible, not standard |
| Clipper2 | not stated in notes | Polygon boolean and offset | Boost Software License 1.0 [recall] | A | recall | JS ports clipper2-js, clipper2-wasm: open, check licence |
| Kiri:Moto (GridSpace) | not stated in notes | Browser slicing and CAM | MIT [recall] | A | recall | Roughing, contour, pocket, drill, lathe, laser, FDM |
| PyCAM | not stated in notes | 2.5D/3D CAM | GPL-3 [recall] | B | recall | Mostly unmaintained |
| bCNC | not stated in notes | G-code sender, autolevel, simple CAM | GPL-2 [recall] | B | recall | |
| CAMotics | not stated in notes | G-code simulation | GPL-2 [recall] | B | recall | |
| LinuxCNC | https://linuxcnc.org/docs | Controller; RS274NGC G-code docs | GPL-2 [recall] | A | recall | |
| GRBL (gnea/grbl) | github.com/gnea/grbl | AVR controller; G-code subset wiki | GPL-3 [recall] | A | recall | |
| FluidNC | not stated in notes | ESP32 GRBL-compatible; wiki lists G/M-codes | GPL-3 [recall] | A | recall | Web UI on controller |
| jscut (cam.js), OpenBuilds CAM | not stated in notes | Browser 2D CAM | GPL-3, check [recall] | B | recall | |
| Estlcam, Carbide Create, Easel | not stated in notes | Closed CAM tools | Paid or closed [recall] | C | recall | Pointers only |
| CNC-Simulator libraries | not stated in notes | In-browser simulation | Check [recall] | B | recall | |

## 10. Sheet goods and woodworking

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| SVGnest | https://github.com/Jack000/SVGnest | JS nesting in browser | MIT [recall] | A | recall | |
| Deepnest | not stated in notes | Electron nesting fork | GPL-3 [recall] | B | recall | |
| libnest2d | not stated in notes | C++ nesting, used by PrusaSlicer and Cura arrange | LGPL-3 [recall] | A | recall | |
| Tool-maker and forum guides on hold-down, tabs, up/down/compression cutters | Amana, Onsrud pages and forums | Rules of thumb | Copyrighted [recall] | B | recall | Vacuum hold: force = pressure x sealed area (60 kPa x 0.01 m^2 = 600 N); small parts lose hold below about 2000 mm^2; onion skin 0.2-0.5 mm; tabs 3-6 mm wide, 1-3 mm high, spacing 150-300 mm [recall] |
| Hettich, Blum, Hafele catalogues | vendor sites | 32 mm system, cam-lock, dowel data | Copyrighted, readable [recall] | B | recall | 32 mm system: 5 mm holes on 32 mm centres, 37 mm from front edge [recall]; dado width = sheet thickness minus 0.1 to 0.3 mm (18 mm ply often 17.5-17.8 mm) [recall] |
| APA publications | https://www.apawood.org | Plywood and Panel Design Specification, EWS Form S, span tables | Copyrighted, publicly readable [recall] | B | recall | Panel stiffness from datasheets [recall]: MDF E about 3 GPa, particleboard 2-3, plywood 5-9 along face grain |
| ANSI A208.1 / A208.2 | not stated in notes | MDF and particleboard | Paid [recall] | C | recall | Summary tables in FPL and manufacturer datasheets |
| AWI/AWMAC/WI Architectural Woodwork Standards; ANSI/KCMA A161.1; BIFMA X5.5 | not stated in notes | Casework tests (A161.1: shelf load 15 lb/ft^2 for 1 week with deflection limit [recall]) | Paid [recall] | C | recall | No public-domain casework standard apart from FPL |

Shelf-deflection formulas are textbook; limits L/300 (casework) to L/200 (utility), creep factor 2 [recall].

## 11. Injection moulding and tooling

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Protolabs, Xometry, Fictiv, Hubs, Stratasys Direct design guides | vendor sites | Vendor DFM rules, mould classes | Copyrighted, publicly readable [recall] | B | recall | Typical numbers [recall]: wall 1-3 mm; ribs 50-60% of wall, height <= 3x wall; draft 0.5-2 deg (1-3 deg textured); boss OD 2-2.5x ID; fillet >= 0.25-0.5 wall. Plan row `maker-guides` |
| Resin-maker design guides: Covestro, BASF (Ultradur, Ultramid), DuPont (Zytel), Celanese (Celcon, Hostaform), SABIC, Lanxess, Eastman | vendor sites | Resin design rules | Copyrighted, publicly readable [recall] | B | recall | |
| SPI/SPE mould classes | not stated in notes | Classes 101-105 by cycles (101 over 1M, 102 under 1M, 103 under 500k, 104 under 100k, 105 under 500) | Not given | B | recall | |
| Mould component catalogues: DME, HASCO, Misumi, Meusburger, Progressive Components, Superior | vendor sites | Ejector pins (1-12 mm), return pins, guide pillars | Copyrighted; CAD downloads carry own terms [recall] | B | recall | |
| Undercut and parting-line papers | see list below | Algorithm references | Publisher copyright; some open-access copies [recall] | B | search | Fu, Fuh, Nee optimal parting direction (https://research.polyu.edu.hk/en/publications/generation-of-optimal-parting-direction-based-on-undercut-feature/); Nee et al. CIRP Annals 1998; Ye, Fuh, Lee J. Mech. Des. 2004; Serrar and Gabriele chapter (https://rd.springer.com/content/pdf/10.1007/978-0-387-35187-2_18.pdf); UJaen demoldability paper (https://rujapre.ujaen.es/bitstreams/f0bcf21d-a1a9-4a8b-b885-50cdda9436f7/download; open access not checked); https://core.ac.uk/download/48631363.pdf [search]. Banerjee and Gupta CAD 2007; Chakraborty and Reddy CAD 2009; Priyadarshi and Gupta [recall] |
| Open mould-filling research | OpenFOAM interFoam, ESI OpenFOAM-plus; Gmsh plus FEniCS codes | Polymer filling research | GPL-3 [recall] | A | recall | Research grade only; "injectionMoldingFoam" is unconfirmed, doubtful: the notes marked it with a question mark. Use analytic estimates |
| Moldflow, Moldex3D, Cadmould | vendor sites | Commercial filling simulation | Commercial [recall] | C | recall | Pointer |
| Beaumont (Runner and Gating), Rosato (Injection Molding Handbook), Kazmer (Injection Mold Design Engineering) | books | Clamp tonnage, cooling time | Paid [recall] | C | recall | Cooling-time formula and clamp numbers [recall]: Pcav 20-50 MPa average, 2-5 tons/in^2, 1 ton/in^2 about 15.5 MPa, margin 10-20% |
| Wikipedia "Injection moulding" | wikipedia.org | Overview, formulas | CC BY-SA | A | recall | |

## 12. How things are made and how companies develop products

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| PatentsView bulk downloads | https://patentsview.org | Patent data tables | CC BY 4.0 [search] | A | search | Bulk files are the intended route; legacy API ending, use the PatentSearch API, which has rate limits [search] |
| USPTO bulk data | bulkdata.uspto.gov ; data.uspto.gov | Full-text XML of grants and applications since 1976 | US government works, public domain [recall] | A | recall | |
| Google Patents Public Data (BigQuery) | patents-public-data | Patent tables | CC BY 4.0 [recall] | B | recall | Needs a Google Cloud account; query costs. Google Patents web UI terms forbid scraping [recall] |
| CPC scheme; USPC legacy | cooperativepatentclassification.org | Classification: B29C 45, B29C 33, B23C, B23Q, B27, B26D, B21, B22, B33Y, F16 (F16B, F16C, F16H, F16D, F16J, F16L), G05B 19/4097; USPC 264, 425 | Open, CC-like [recall] | A | recall | |
| Open Source Ecology | wiki.opensourceecology.org | Global Village Construction Set | CC BY-SA / OHL [recall] | A | recall | |
| OSHWA certification directory | certification.oshwa.org | Open-hardware listing | Not checked [recall] | A | recall | API or listing not confirmed by search |
| RepRap wiki | reprap.org | 3D-printer knowledge | CC BY-SA / GFDL [recall] | A | recall | |
| Appropedia | appropedia.org | Appropriate technology | CC BY-SA [recall] | A | recall | |
| Wikifactory | wikifactory.com | Hardware platform | Per-project licences [recall] | B | recall | |
| CERN OHL projects on GitHub and GitLab | github.com ; gitlab.com | Open hardware | Per repository | A | recall | Plan row `open-hardware` |
| MIT OCW 2.008 and 2.810 | https://ocw.mit.edu | Design and manufacturing courses | CC BY-NC-SA 4.0 [recall] | A | recall | Non-commercial only. Plan row `open-courseware` |
| LibreTexts engineering | libretexts.org | Textbooks | Mostly CC BY-NC-SA or CC BY [recall] | A | recall | |
| Fab Academy documentation | fabacademy.org | Student project docs | Check licence [recall] | B | recall | |
| NASA Systems Engineering Handbook SP-2016-6105 Rev2; NPR 7123.1 | NASA sites | Product-development process | Public domain [recall] | A | recall | |
| DoD standards and handbooks | quicksearch.dla.mil ; assist.dla.mil | MIL-STD-31000B (technical data packages); MIL-STD-1629A (FMECA, cancelled 1998, still circulates); MIL-STD-882E; MIL-HDBK-338B; MIL-HDBK-61A | Public; distribution statements apply [recall] | B | recall | Same ASSIST access conflict as in pack 2 |
| DAU / DoD Systems Engineering Guidebook | not stated in notes | Systems engineering | Public [recall] | A | recall | |
| FDA Design Control Guidance (1997) | FDA site | Design controls | Public domain [recall] | A | recall | 21 CFR 820.30 in pack 1. QMSR since 2026 refers to ISO 13485 (paid) [recall] |
| AIAG manuals (APQP, PPAP, AIAG-VDA FMEA) | aiag.org | Product and process quality | Paid, copyrighted [recall] | C | recall | Public summaries by ASQ and supplier manuals |
| ASQ summaries; Ford, GM, Stellantis supplier quality manuals | company sites | 5 APQP phases, 18 PPAP elements, Control Plan, PFMEA, MSA, SPC outlines | Copyrighted, readable [recall] | B | recall | |

## 13. Ratings of standard hardware, and standard-part libraries

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Wire rope: FED SPEC RR-W-410; ASTM A1023; ASME B30.30; B30.9 | ASSIST (RR-W-410) | Breaking force, design factors | RR-W-410 public (superseded by A1023/B30.30); others paid [recall] | B | recall | Design factor 5:1 general lifting, B30.9 slings 5:1 [recall]. Catalogues: Wire Rope Technical Board, Bridon, WireCo (copyrighted) |
| Chain and shackles: RR-C-271; ASME B30.26; ASTM A952; NACM tables | ASSIST | Working load limits | RR-C-271 public; others paid [recall] | B | recall | 3/4 in forged shackle WLL 4.75 t, 6:1 [recall, check]; chain grades 30, 43, 70, 80, 100, proof 2x WLL, breaking 4x [recall] |
| Fastener property classes | Fastenal, Bossard tables; Wikipedia "Bolt grade"; ASTM A307, A325, A354, A449 | Strength and proof data | Vendor tables copyrighted; Wikipedia CC BY-SA [recall] | B | recall | ISO 898-1 [recall]: 8.8 (800/640 MPa), 10.9 (1040/940), 12.9 (1220/1100). Stress area As = 0.7854*(d - 0.9382*p)^2; shear about 0.6 UTS |
| NASA Fastener Design Manual RP-1228 (1990) | https://ntrs.nasa.gov | Fastener design | Public domain [recall] | A | recall | NASA-STD-5020 in pack 2 |
| Bearing life | SKF, Timken, NSK catalogues | L10 = (C/P)^p, p=3 ball, 10/3 roller (ISO 281 paid) | Copyrighted, readable [recall] | B | recall | |
| Tubing and hose ratings | Swagelok tube data; Parker hose catalogue | Working pressures; Barlow P = 2*S*t/D | Copyrighted, readable [recall] | B | recall | Burst 4x working (SAE 4:1); safety factors [recall]: wire rope 5, chain 4, shackle 5-6, fasteners 0.75-0.9 of proof, hoses 4:1. ASME B31.3/B31.1/BPVC and SAE J517 paid; BPVC has read access on ASME's site [recall] |
| BOLTS | https://github.com/boltsparts/BOLTS | Fasteners, bearings, washers, profiles from standards tables | Conflict: GPL/LGPL/CC mix per file [recall] versus "LGPL-ish" [recall] | A | recall | Plan row `datasheets` |
| FreeCAD Fasteners workbench | https://github.com/shaise/FreeCAD_FastenersWB | ISO/DIN screws, nuts, washers | LGPL-2.1 [recall] | A | recall | |
| FreeCAD Parts library | freecad.org | Open part geometry | LGPL/CC [recall] | A | recall | Plan row `datasheets` |
| cq_warehouse | cq_warehouse (CadQuery) | Fasteners, bearings, threads, chains, sprockets | Conflict: MIT-style [recall] versus Apache-2 [recall] | A | recall | Python only |
| bd_warehouse | build123d port | Same | Apache-2.0 [recall] | A | recall | |
| NopSCADlib | https://github.com/nophead/NopSCADlib | OpenSCAD printer parts | GPL-3.0 [recall] | B | recall | Reference only |
| BOSL2 | https://github.com/BelfrySCAD/BOSL2 | Threads, gears, screws | BSD-2-Clause [recall] | A | recall | |
| KiCad 3D packages | https://gitlab.com/kicad/libraries/kicad-packages3D | STEP models of electronic components | CC-BY-SA 4.0 with exception allowing use in products [recall] | A | recall | Generated by CadQuery scripts in kicad-packages3D-generator. Plan row `datasheets` |

Plan: port the standard tables (ISO 4014, 4032, 4762, 7089 and similar) into our own code; GPL libraries are data references only.

## 14. Failure records for testing diagnosis

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| NASA Lessons Learned (LLIS) | https://www.nasa.gov/nasa-lessons-learned/ ; https://data.nasa.gov/dataset/nasa-engineering-network-lessons-learned ; https://nasa.github.io/mika/data/LLIS.html | Lessons with cause and recommendation | Mostly US public domain | A | search | Public search; the bulk file may be internal only [search]. Plan row `nasa` |
| NTSB CAROL | ntsb.gov | Causal text, component | US government, public [recall] | A | recall | No snippet seen |
| CSB reports | csb.gov | Chemical incident reports | US government, public [recall] | A | recall | |
| NHTSA recalls, complaints, investigations | https://www.nhtsa.gov/nhtsa-datasets-and-apis | Flat files and API | US government, public [recall] | A | recall | Plan row `recalls` |
| CPSC recalls API | https://www.saferproducts.gov/RestWebServices/ | Recalls | Public data, free [recall] | A | recall | Plan row `recalls` |
| FAA SDR database | faa.gov | Service difficulty reports | US government, public [recall] | A | recall | |
| OSHA enforcement data | enforcedata.dol.gov API | Inspection and incident data | Public; key needed [recall] | A | recall | |
| ASM Handbook Vol 11 | ASM International | Failure analysis cases | Paid [recall] | C | recall | |
| Failure Knowledge Database (Japan, JST) | not stated in notes | Cause-labelled cases | Free [recall] | B | recall | |
| Engineering Failure Analysis journal | publisher | Case studies | Copyrighted [recall] | C | recall | |

Use: give the design or spec, not the outcome, of a historic failure and score whether the assistant flags the documented cause. Leakage risk: models know famous cases; prefer obscure NHTSA or CPSC items and perturbed variants.

## 15. Benchmarks for the assistant itself

Several 2026-dated arXiv entries came from snippets only; check each exists and read its licence.

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| EngDesign (NeurIPS 2025 D&B) | https://arxiv.org/html/2509.16204v2 | 101 design tasks, 9 domains, 473 gradable items | Check | B | search | |
| EngiBench | https://arxiv.org/html/2509.17677v1 | Contamination-limited engineering problems | Check | B | search | |
| ERI Benchmark | https://arxiv.org/pdf/2603.02239 | Taxonomy-driven, 9 fields | Check | B | search | Hit labelled |
| OpenSeeSimE | Springer post | VLM questions on simulation images | Check | B | search | |
| FE Mechanical study (ChatGPT) | https://arxiv.org/pdf/2309.15866 | FE practice exam | Copyrighted; question text not redistributable | B | search | |
| 126-question mechanics exam study | https://www.arxiv.org/pdf/2401.12983 | Statics, dynamics, vibration, fluids MCQs | Check | B | search | |
| CAD-bench (ICML 2026) | https://icml.cc/virtual/2026/67851 | Agentic CAD, 17 tasks in 4 tiers | Check | B | search | Conflict inside the note: a second entry says a 179-task draft |
| Text2CAD-Bench | https://arxiv.org/pdf/2605.18430 | 600 curated tasks, 4 tiers | CC BY 4.0 licence page seen | A | search | |
| CadBench | arXiv 2605.10865 | 18,000 samples, 6 families | Check | B | search | |
| BenchCAD | search hit | 17,900 CadQuery programs, 106 families | Check | B | search | |
| CADTESTBENCH, CAD-from-Code | arXiv hits | Executable tests; deterministic evaluation | Check | B | search | |
| LMBuild | https://arxiv.org/pdf/2610.04292 | LLM agents building structures | Check | B | search | |
| Docker local tool-calling evaluation | docker.com/blog/local-llm-tool-calling-a-practical-evaluation | Tool-calling comparison of local models | Not seen | B | search | |
| GSM-style physics sets | not stated in notes | Physics problems | Not given | B | recall | Named without detail |

## 16. Language models, runtimes, embedding models and fine-tuning tools

Model names and versions move monthly; names below come from search snippets and could not be checked against the vendor catalogues. Sizes are at 4-bit unless noted; about 60-70% of RAM is usable for weights [recall].

### Hosted Claude and agent tooling

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Claude API (Console) | not stated in notes | Pay-per-use model access; Message Batches at 50% cost | Paid | C | recall | From the assistant's own tooling documentation, not a web page. IDs and prices per MTok (cached 2026-11-03): claude-opus-5-5 $4/$20, claude-sonnet-5-5 $2/$10, claude-haiku-5-5 $0.10/$0.50 |
| Claude Code headless mode | https://code.claude.com/docs/en/headless | Scripted runs with -p, --output-format, --json-schema, --max-turns, --mcp-config, --strict-mcp-config | Subscription OAuth is the default for Pro, Max, Team, Enterprise [search] | C | search | If ANTHROPIC_API_KEY is set it takes precedence and bills that key [search]. Flags are version dependent; check https://code.claude.com/docs/en/cli-reference |
| Claude Agent SDK | code.claude.com/docs/en/agent-sdk | Claude Code as a library; in-process tools via createSdkMcpServer | OAuth login is meant for ordinary use; products or services should use API keys; third parties may not offer claude.ai login or route requests through plan credentials [search] | C | search | Reading is ambiguous for a personal SDK script; check the legal page. `claude setup-token` gives a one-year token for CI [search]. A DEV Community post (secondary) supports individual use |
| Subscription usage limits | Anthropic support pages | Five-hour and weekly limits, shared with chat | Per plan | C | search | Old secondary figures: Max 5x about 50-200 Claude Code prompts per five hours, Max 20x about 200-800. Third-party claims on 2026 changes conflict and are unchecked |

### Local runtimes

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Ollama | ollama.com | OpenAI-compatible chat and tools at http://localhost:11434/v1/ | Not given | A | search | Compatibility "experimental"; /v1/embeddings added in v0.13.3 per one source [search] |
| LM Studio | lmstudio.ai | /v1/chat/completions and /v1/responses with tools (0.3.6+); MLX engine; /v1/embeddings | Not given | B | search | Small models may emit malformed tool calls. One 16 GB field report: better than Ollama for an agent client at 32,768 context [search] |
| llama.cpp llama-server | github.com/ggml-org/llama.cpp | Chat, embeddings | Not given | A | search | Function calling needs --jinja; embeddings need --embeddings [search] |
| MLX mlx_lm.server | github.com/ml-explore/mlx-lm | /v1/chat/completions | Not given | A | search | Tool use lagged; gpt-oss stop-token bug; "not recommended for production" [search, secondary, possibly dated] |
| mlx-openai-server | third-party | Claims embeddings and tool calling | Not given | B | search | |

### Open-weight models

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| gpt-oss-20b | Ollama and LM Studio catalogues | About 21B total / 3.6B active MoE, about 14 GB; native function calling | Apache 2.0 [search] | A | search | Card says runs within 16 GB; LM Studio lists at least 12 GB RAM; reports of weak multi-tool reliability [search] |
| gpt-oss-120b | same | Large model | Apache 2.0 | A | search | Single 80 GB GPU, about 65 GB in Ollama; too large for a laptop |
| Qwen3 8B | catalogues | About 5 GB; most often recommended for tool calling at 16 GB [search] | Apache 2.0 [search] | A | search | |
| Qwen3 14B | catalogues | About 9 GB | Apache 2.0 [search/recall] | A | search | |
| Qwen3 32B | catalogues | About 19 GB at Q4, tight at 24 GB [recall] | Not given | A | recall | |
| Qwen3 4B, Qwen3.5 4B / 9B / 2B | catalogues | 8 GB-class and 16 GB-class models (about 2.5 GB for 4B) | Not given | A | search | Qwen3.5 names as in search, not checked. Results also mentioned Qwen3.6/3.8, which could not be checked |
| Gemma 3 small, Gemma 3 27B, Gemma 4 12B | catalogues | About 3 GB small; 27B Q4 about 16 GB [recall]; 12B about 7-8 GB [search] | Gemma licence [recall] | B | search | Gemma 4 names could not be checked. One source's "Gemma 4 27B" flagged as unlikely to fit 16 GB; doubtful: version name not seen elsewhere |
| Llama 3.2 3B | catalogues | About 2 GB | Not given | B | recall | |
| Mistral Small 3.x 24B | catalogues | About 14 GB | Apache 2.0 [recall] | A | recall | |
| GLM-4.7 32B | search hit | Pick from one source | Not given | B | search | Flagged as unlikely to fit 16 GB; doubtful: name could not be checked |

### Embedding models

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| nomic-embed-text v1.5 | Ollama | 768 dims (Matryoshka to 64), about 137M params, about 274 MB; 8,192 tokens native, Ollama card 2,048 unless num_ctx raised | Not given | A | search | Changing the embedding model means re-embedding everything [recall] |
| embeddinggemma 300M | Ollama, LM Studio | 768 dims (truncate to 128), 2,048-token input | Gemma licence [recall] | B | search | |
| bge-m3 | Ollama | 1024 dims, about 568M params, 8,192 tokens, about 1.2 GB | MIT [search] | A | search | |
| qwen3-embedding 0.6B | Ollama | 1024 dims (down to 32), about 639 MB, 32K tokens; larger sizes up to 4096 dims | Not given | A | search | |

### Open-weight generative CAD models

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| CAD-Coder | gudo7208/CAD-Coder | Qwen2.5-7B-Instruct, SFT then GRPO, text to CadQuery; NeurIPS 2025; 110K triplets + 1.5K CoT [search] | Apache-2.0 [search] | A | search | |
| Text-to-CadQuery (arXiv 2505.06507) | arxiv.org | Six open LLMs fine-tuned; best top-1 exact match 69.3% (from 58.8%) [search] | Weights and licence not seen | B | search | Data in pack 8 |
| Zero-To-CAD-Qwen3-VL-2B | mokau | Rendered views to CadQuery, 2B | Apache-2.0 [search] | A | search | |
| FutureCAD-7B | jhlee11 | Text to CAD | Unknown | B | search | |
| cadrille (arXiv 2505.22914) | arxiv.org | Multimodal to CadQuery with RL | Not checked | B | search | Qwen2-VL base 2B [recall] |
| CAD-Recode | project page | Point cloud to CadQuery | Not checked | B | search | Qwen2-1.5B base [recall] |
| Text2CAD (Khan et al., NeurIPS 2024) | project page | Text to sketch-extrude sequences | CC-BY-NC [recall] | B | recall | |
| CADmium (arXiv 2507.09792) | arxiv.org | Fine-tuned code LM for sequential CAD | Not seen | B | search | |
| BrepGen, SolidGen | project pages | Direct B-rep generation | BrepGen MIT "??" [recall] | B | recall | Licence doubtful: the note itself marks it unsure |

### Fine-tuning tools and services

| Source | Where | What it gives the project | Licence or terms as reported | Tier | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| mlx-lm LoRA / QLoRA | github.com/ml-explore/mlx-lm | mlx_lm.lora on a Mac; train/valid/test .jsonl in chat, completions or text format | Not given | A | search | 16 GB+ baseline, 32 GB for 7B at full quality; a 16 GB example used --batch-size 2 --num-layers 8 --rank 4. Speed [search]: about 475 tokens/s on M2 Ultra (Llama 7B, WikiSQL, 1,000 iters), about 250 tokens/s on M1 Max 32 GB. No fanless-laptop figure found |
| Unsloth (gpt-oss fine-tuning) | search hit | Open-tooling fine-tune of gpt-oss | Not given | A | search | Page exists in results |
| Rented GPU: RunPod, Modal, Lambda, Together | provider sites | H100 about $2-4 per GPU-hour | Provider terms | C | search | RunPod about $2.89-3.19 secure, $1.99-2.69 community; Together cluster $3.99; Modal about $3.95; Lambda $2.99-3.99; per-second billing at RunPod and Modal [search] |
| Together AI managed fine-tuning | together.ai | Billed per million tokens, per-job minimum | Provider terms | C | search | Check weight export terms [recall] |
| OpenAI fine-tuning | platform.openai.com | Hosted model tuning | Paid | C | search | Wound down: no longer accessible to new users [search]. Training about $25/M tokens (gpt-4.1, gpt-4o), $5 gpt-4.1-mini, $1.50 gpt-4.1-nano; RFT $100/hour (third-party tracker); base-model shutdowns Oct 2026 and Jan 14 2027 (secondary). No weight export stated [search] |
| Model Context Protocol SDK | npm @modelcontextprotocol/sdk | Stdio MCP server for tools | Not given | A | recall | |

## Do not collect

One line per source, with the reason as reported. These hosts form the collector denylist. Tier B hosts whose terms bar automation are included: the owner may read them by hand.

- McMaster-Carr (mcmaster.com): terms bar page and screen scraping and bots, and copying or mirroring content except CAD as expressly allowed; a Product Information API with rate limits exists and appears to need customer credentials and written permission; CAD is free for individual download but permitted uses are not fully read [search, truncated]. Named in the plan.
- GrabCAD Library: user-uploaded models with uploader licences; terms prohibit scraping [recall]. Named in the plan.
- TraceParts: free CAD for registered users; terms restrict bulk use and redistribution [recall].
- 3D ContentCentral (Dassault): signup; terms restrict redistribution [recall].
- Misumi CAD downloads: personal design use, no redistribution, no robots [recall].
- iFixit (content, developer API): content CC BY-NC-SA; API free for non-commercial with rate limits, commercial from $100/mo; terms state that training AI models on content is prohibited [search].
- ICC codes viewer (codes.iccsafe.org): terms reserve all rights, bar commercial use, copy disabled [search].
- NFPA free-access viewer: view-only terms [search].
- ASTM Reading Room: download and scraping barred [recall].
- ANSI IBR Portal (ibr.ansi.org): reproduction forbidden [recall].
- UL Standards view-only (shopulstandards.com, ulse.org): forbidden [recall].
- ASHRAE read-only versions: download forbidden [recall].
- ISO Online Browsing Platform (iso.org/obp): terms forbid [search].
- IEC webstore previews and Electropedia standards text: forbidden for standards text [recall].
- IEEE GET Program (ieeexplore.ieee.org): automated collection forbidden [recall].
- JEDEC standards downloads: automated bulk download not permitted [recall].
- AISC specifications: bulk copying and redistribution not authorised [recall].
- ASCE 7 hazard tool (asce7hazardtool.online): lookups only under site terms [recall].
- DLA ASSIST (assist.dla.mil, quicksearch.dla.mil): no scripted bulk crawl until written permission; homepage cites the Computer Fraud and Abuse Act [search].
- EUR-Lex bulk data dump: behind an EU Login account, and collectors never log in [search].
- Google Patents web UI: terms forbid scraping [recall]. Use PatentsView or the BigQuery tables.
- USPS Publication 52 pages (pe.usps.com): USPS terms of use apply to automated access [search].
- CPSC Regulatory Robot (business.cpsc.gov): interactive tool, no API; do not scrape [search].
- Vendor chip-load charts and design guides (Freud, Tools Today, Protolabs and others): copyrighted; facts and citation only, no bulk use without permission [search/recall].
- Onshape free-plan translation API: free-plan documents are public and not for commercial use; call allowance small [search/recall]. Not a collection route.
- Research datasets with non-commercial licences (ABC, Fusion 360 Gallery, AutoMate, Point2CAD and similar): collection is opt-in per plan; the licence forbids commercial use [search/recall].
- Pirated books: forbidden by the plan.

## Gaps the research found

- NAFEMS targets for LE11, T1, T2, T4 and the FV series were not seen; they need a second pass in the Abaqus and Altair documentation.
- No CalculiX or Elmer NAFEMS results found by search; MFEM, deal.II, Elmer and WASM builds of solvers were not searched.
- No public print or moulding defect dataset found beyond a student-project print defect set (TUM) and MFGNet-Gear; no public DFM benchmark with pass/fail rule labels beyond BenDFM.
- No dataset of moulded parts with tooling data found.
- UN Manual of Tests section 38.3 content did not come up in search; no FCC search results; no Sandia, LANL or AIAA V&V guidance found by search.
- No open Parasolid .x_t reader found; no maintained browser build of OpenVDB or NanoVDB; no mature browser voxel FE solver or JS/WebGPU SDF library.
- No pure public-domain worked example for router cutting power found; no explicit statement found on whether a personal Agent SDK script on a subscription is allowed.
- No documented policy on batch jobs under a subscription; no MacBook Air fine-tuning speed figure; no statement that OpenAI fine-tuning exports weights.
- No general mechanical-engineering or manufacturing reasoning open model found; only CadQuery generators.
- Search covered about 12 queries for geometry and 4 for manufacturing, so licences and sizes tagged [recall] are largely unchecked.
