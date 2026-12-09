import { useState, useRef, useCallback, useEffect } from 'react';
import { grantsApi, fundingApi, swarmFeedbackApi } from '../lib/api';
import type { SwarmExportOptions } from '../lib/exportDocx';
import { readDocumentText, isSupportedDocument, UnsupportedDocumentError } from '../lib/readDocumentText';
import EmojiIcon from '../components/EmojiIcon';
import { detectSearchKind } from '../features/research/searchKind';

// Per-paper text budget sent to the swarm (keeps the prompt within model limits).
const MAX_CHARS_PER_FILE = 8000;

// ─── Disease / Condition list ─────────────────────────────────────────────────

const DISEASES: { group: string; items: string[] }[] = [
  { group: "Cancer — CNS / Brain", items: ['Glioblastoma (GBM)', 'Diffuse Intrinsic Pontine Glioma (DIPG)', 'Glioma (Low-Grade)', 'Meningioma', 'Medulloblastoma', 'Ependymoma', 'Primary CNS Lymphoma', 'Brain Metastases'] },
  { group: "Cancer — Hematologic", items: ['Acute Myeloid Leukemia (AML)', 'Acute Lymphoblastic Leukemia (ALL)', 'Chronic Myeloid Leukemia (CML)', 'Chronic Lymphocytic Leukemia (CLL)', 'Multiple Myeloma', 'Hodgkin Lymphoma', 'Diffuse Large B-Cell Lymphoma (DLBCL)', 'Follicular Lymphoma', 'T-Cell Lymphoma', 'Myelodysplastic Syndrome (MDS)', 'Myeloproliferative Neoplasms'] },
  { group: "Cancer — Solid Tumors", items: ['Breast Cancer (HR+)', 'Breast Cancer (HER2+)', 'Triple-Negative Breast Cancer (TNBC)', 'Non-Small Cell Lung Cancer (NSCLC)', 'Small Cell Lung Cancer (SCLC)', 'Colorectal Cancer', 'Pancreatic Ductal Adenocarcinoma', 'Hepatocellular Carcinoma', 'Cholangiocarcinoma', 'Gastric / Gastroesophageal Cancer', 'Esophageal Cancer', 'Ovarian Cancer', 'Cervical Cancer', 'Endometrial Cancer', 'Prostate Cancer', 'Bladder Cancer', 'Renal Cell Carcinoma', 'Thyroid Cancer', 'Head & Neck Squamous Cell Carcinoma', 'Melanoma', 'Merkel Cell Carcinoma', 'Sarcoma (Soft Tissue)', 'Osteosarcoma', 'Ewing Sarcoma', 'Neuroblastoma', 'Wilms Tumor', 'Retinoblastoma', 'Mesothelioma', 'Adrenocortical Carcinoma', 'Pheochromocytoma / Paraganglioma'] },
  { group: "Neurological & Psychiatric", items: ["Alzheimer's Disease", "Parkinson's Disease", 'Amyotrophic Lateral Sclerosis (ALS)', 'Multiple Sclerosis', "Huntington's Disease", 'Frontotemporal Dementia (FTD)', 'Lewy Body Dementia', 'Traumatic Brain Injury (TBI)', 'Spinal Cord Injury', 'Epilepsy', 'Stroke / Ischemic Stroke', 'Neuropathic Pain', 'Migraine', 'Major Depressive Disorder', 'Bipolar Disorder', 'Schizophrenia', 'Post-Traumatic Stress Disorder (PTSD)', 'Autism Spectrum Disorder (ASD)', 'Attention-Deficit/Hyperactivity Disorder (ADHD)', 'Anxiety Disorders'] },
  { group: "Cardiovascular", items: ['Heart Failure (HFrEF)', 'Heart Failure (HFpEF)', 'Coronary Artery Disease', 'Myocardial Infarction', 'Atrial Fibrillation', 'Hypertension', 'Pulmonary Arterial Hypertension', 'Aortic Stenosis', 'Dilated Cardiomyopathy', 'Hypertrophic Cardiomyopathy', 'Peripheral Artery Disease', 'Venous Thromboembolism (VTE)'] },
  { group: "Metabolic & Endocrine", items: ['Type 1 Diabetes', 'Type 2 Diabetes', 'Obesity', 'NASH / NAFLD', 'Metabolic Syndrome', 'Hypothyroidism / Hyperthyroidism', "Cushing's Disease", 'Acromegaly', 'Polycystic Ovary Syndrome (PCOS)', 'Osteoporosis'] },
  { group: "Infectious Disease", items: ['HIV/AIDS', 'Tuberculosis (TB)', 'Malaria', 'COVID-19 / SARS-CoV-2', 'Influenza', 'Hepatitis B', 'Hepatitis C', 'Clostridioides difficile Infection', 'Sepsis', 'Antimicrobial Resistance (AMR)', 'Dengue Fever', 'Ebola', 'Zika Virus', 'Leishmaniasis', 'Chagas Disease'] },
  { group: "Autoimmune & Inflammatory", items: ['Rheumatoid Arthritis', 'Systemic Lupus Erythematosus (SLE)', "Crohn's Disease", 'Ulcerative Colitis', 'Psoriasis / Psoriatic Arthritis', 'Ankylosing Spondylitis', "Sjögren's Syndrome", 'Systemic Sclerosis / Scleroderma', 'Vasculitis', 'Celiac Disease'] },
  { group: "Pulmonary & Respiratory", items: ['Chronic Obstructive Pulmonary Disease (COPD)', 'Asthma', 'Idiopathic Pulmonary Fibrosis (IPF)', 'Sarcoidosis', 'Cystic Fibrosis', 'Pulmonary Embolism', 'Obstructive Sleep Apnea', 'Interstitial Lung Disease (ILD)'] },
  { group: "Rare & Genetic Diseases", items: ['Sickle Cell Disease', 'Hemophilia A / B', 'Duchenne Muscular Dystrophy', 'Spinal Muscular Atrophy (SMA)', 'Phenylketonuria (PKU)', "Gaucher's Disease", "Fabry's Disease", 'Marfan Syndrome', 'Neurofibromatosis', 'Tuberous Sclerosis', 'Fragile X Syndrome', "Tay-Sachs Disease", "Wilson's Disease", 'Hereditary Transthyretin Amyloidosis (hATTR)'] },
  { group: "Renal & Urological", items: ['Chronic Kidney Disease (CKD)', 'Acute Kidney Injury (AKI)', 'IgA Nephropathy', 'Focal Segmental Glomerulosclerosis (FSGS)', 'Lupus Nephritis', 'Diabetic Nephropathy', 'Polycystic Kidney Disease (PKD)'] },
  { group: "Musculoskeletal & Bone", items: ['Osteoarthritis', 'Osteoporosis', 'Gout', 'Fibromyalgia', 'Bone Metastases'] },
];

// ─── Grant type list ──────────────────────────────────────────────────────────

const GRANT_TYPES: { group: string; items: string[] }[] = [
  { group: 'NIH — Research Grants (R series)', items: ['NIH R01 (Standard Research Project)', 'NIH R21 (Exploratory/Developmental)', 'NIH R03 (Small Research Grant)', 'NIH R15 (AREA — Academic Research Enhancement)', 'NIH R34 (Clinical Trial Planning)', 'NIH R41 (SBIR Phase I)', 'NIH R42 (SBIR Phase II)', 'NIH R43 (STTR Phase I)', 'NIH R44 (STTR Phase II)'] },
  { group: 'NIH — Career Development (K series)', items: ['NIH K99/R00 (Pathway to Independence)', 'NIH K08 (Mentored Clinical Scientist)', 'NIH K23 (Mentored Patient-Oriented Research)', 'NIH K24 (Midcareer Patient-Oriented Research)', 'NIH K22 (Career Transition)', 'NIH K25 (Mentored Quantitative Research)', 'NIH K01 (Mentored Research Scientist Development)'] },
  { group: 'NIH — Training & Fellowships', items: ['NIH F30 (MD/PhD Fellowship)', 'NIH F31 (Predoctoral Fellowship)', 'NIH F32 (Postdoctoral Fellowship)', 'NIH F99/K00 (Predoctoral to Postdoctoral Transition)', 'NIH T32 (Institutional Training Grant)'] },
  { group: 'NIH — Program & Center Grants', items: ['NIH P01 (Program Project Grant)', 'NIH P20 (Exploratory Center)', 'NIH P30 (Core Center Grant)', 'NIH P50 (Specialized Center)', 'NIH U01 (Cooperative Research Project)', 'NIH U54 (Specialized Center — Cooperative)'] },
  { group: 'NIH — High-Risk / Transformative', items: ['NIH DP1 (Pioneer Award)', 'NIH DP2 (New Innovator Award)', 'NIH DP5 (Early Independence Award)'] },
  { group: 'NSF — National Science Foundation', items: ['NSF CAREER Award', 'NSF DBI (Biological Infrastructure)', 'NSF MCB (Molecular & Cellular Biosciences)', 'NSF IOS (Integrative Organismal Systems)', 'NSF CBET (Chemical, Bioengineering, Environmental & Transport)', 'NSF SBE (Social, Behavioral & Economic Sciences)', 'NSF RAPID', 'NSF EAGER'] },
  { group: 'DOD / Defense', items: ['DOD CDMRP — Breast Cancer Research Program', 'DOD CDMRP — Prostate Cancer Research Program', 'DOD CDMRP — Lung Cancer Research Program', 'DOD CDMRP — Ovarian Cancer Research Program', 'DOD CDMRP — Brain Cancer Research Program', 'DOD CDMRP — Melanoma Research Program', 'DOD CDMRP — Rare Cancers Research Program', 'DARPA Young Faculty Award (YFA)', 'USAMRAA Investigator-Initiated', 'BARDA (Biomedical Advanced R&D Authority)'] },
  { group: 'Private Foundations & Nonprofits', items: ['American Cancer Society (ACS) Research Scholar Grant', 'American Heart Association (AHA)', 'HHMI Investigator Program', 'HHMI Hanna H. Gray Fellows Program', 'Bill & Melinda Gates Foundation Grand Challenges', 'Simons Foundation', 'Moore Foundation', 'Wellcome Trust (UK)', 'Cancer Research UK (CRUK)', 'Damon Runyon Cancer Research Foundation', 'V Foundation for Cancer Research', 'Stand Up To Cancer (SU2C)', 'Leukemia & Lymphoma Society (LLS)', 'National Multiple Sclerosis Society', "Alzheimer's Association", 'Cystic Fibrosis Foundation', 'Muscular Dystrophy Association (MDA)', "Michael J. Fox Foundation (Parkinson's)", "Alex's Lemonade Stand Foundation (Pediatric)"] },
  { group: 'International & Other', items: ['EU Horizon Europe (ERC Starting Grant)', 'EU Horizon Europe (ERC Consolidator)', 'EU Horizon Europe (ERC Advanced)', 'EU Horizon Europe (MSCA Postdoctoral Fellowship)', 'CIHR (Canada)', 'NHMRC (Australia)', 'DFG (Germany)', 'ANR (France)', 'PCORI (Patient-Centered Outcomes Research)', 'AHRQ (Agency for Healthcare Research & Quality)'] },
];

// ─── Types ────────────────────────────────────────────────────────────────────

interface ArticleLibrary {
  id: string;
  name: string;
  description: string;
  articles: Article[];
  createdAt: string;
  color: string;
}

interface LitFile {
  id: string;
  filename: string;
  content: string;
  size: string;
}

interface Article {
  id: string;
  pmid?: string;
  doi?: string;
  title: string;
  authors: string;
  journal: string;
  year: string;
  abstract: string;
  url: string;
}

interface PaperSummary {
  filename: string;
  identifier?: string;       // PMID / DOI if present
  key_findings: string;
  methodology: string;
  results?: string;
  main_conclusion: string;
  sample_size?: string;      // e.g. "N=120" or "Not reported"
  race_ethnicity?: string;   // cohort race/ethnicity or "Not reported"
  country?: string;          // study country/setting or "Not reported"
  relevance: string;
}

interface HypothesisItem {
  hypothesis: string;
  rationale: string;
  novelty_score: number;
  supporting_evidence: string;
  testability: string;
}

interface SynthesisResult {
  paper_summaries: PaperSummary[];
  field_overview: string;
  research_gaps: string[];
  web_context: string;
  novel_hypotheses: HypothesisItem[];
  specific_aims: string[];
  objectives: string[];
  grant_sections: Record<string, string>;
  source: string;
  model_label?: string;
}

// ─── Funding intelligence types ───────────────────────────────────────────────

interface AgencyOverview {
  id: string;
  label: string;
  available: boolean;
  total: number;
  sampleTitles: string[];
}
interface GapFunding {
  gap: string;
  counts: Record<string, number | null>;
  total_funded: number;
  status: 'unfunded' | 'underfunded' | 'funded';
}
interface FundingResult {
  agencies: AgencyOverview[];
  gap_analysis: GapFunding[];
  summary: { agencies_live: number; agencies_total: number; gaps_analyzed: number; unfunded: number; underfunded: number };
  generated_at: number;
}

const FUNDING_AGENCIES: { id: string; label: string }[] = [
  { id: 'nih', label: 'NIH RePORTER' },
  { id: 'nsf', label: 'NSF Awards' },
  { id: 'ukri', label: 'UKRI / Wellcome' },
  { id: 'erc', label: 'ERC / CORDIS (EU)' },
];

const FUNDING_STATUS_META: Record<GapFunding['status'], { label: string; color: string; bg: string; icon: string }> = {
  unfunded: { label: 'UNFUNDED', color: '#22c55e', bg: 'rgba(34,197,94,0.12)', icon: '🟢' },
  underfunded: { label: 'UNDERFUNDED', color: '#f59e0b', bg: 'rgba(245,158,11,0.12)', icon: '🟡' },
  funded: { label: 'CROWDED', color: '#f87171', bg: 'rgba(239,68,68,0.12)', icon: '🔴' },
};

// ─── AI model options ─────────────────────────────────────────────────────────

const SWARM_MODELS: { id: string; label: string; desc: string }[] = [
  { id: 'auto', label: "Auto (best available)", desc: 'Tries Claude Sonnet → GPT-4o → DeepSeek' },
  { id: 'claude-sonnet', label: "Claude Sonnet 5.5", desc: 'Deepest reasoning & synthesis' },
  { id: 'claude-haiku', label: "Claude Haiku 5.5", desc: 'Fast & economical' },
  { id: 'gpt-4o', label: "GPT-4o", desc: 'OpenAI flagship multimodal' },
  { id: 'deepseek', label: "DeepSeek V3", desc: 'Strong open-weight reasoning' },
];

// ─── Pipeline stages ──────────────────────────────────────────────────────────

const STAGES = [
  { id: 'ingest',     icon: '📚', label: 'Ingesting Literature',      desc: 'Reading and parsing uploaded papers' },
  { id: 'summarise',  icon: '🔍', label: 'Analysing Each Paper',       desc: 'Extracting key findings & methods' },
  { id: 'gaps',       icon: '🕳️', label: 'Mapping Research Gaps',       desc: 'Identifying unresolved questions' },
  { id: 'web',        icon: '🌐', label: 'Web Intelligence Search',    desc: 'Synthesising latest field advances' },
  { id: 'hypothesis', icon: '🧬', label: 'Generating Hypotheses',      desc: 'Creating novel, testable hypotheses' },
  { id: 'aims',       icon: '🎯', label: 'Drafting Specific Aims',     desc: 'Structuring NIH-style aims & objectives' },
  { id: 'compose',    icon: '✍️', label: 'Composing Grant Sections',   desc: 'Writing Specific Aims & Significance' },
  { id: 'funding',    icon: '💰', label: 'Funding Gap Analysis',       desc: 'Cross-checking NIH · NSF · UKRI · ERC for unfunded white-space' },
];

const LIBRARY_COLORS = ['#6366f1', '#0071bc', '#22c55e', '#f59e0b', '#ef4444', '#ec4899', '#14b8a6', '#8b5cf6'];

// ─── Library persistence ──────────────────────────────────────────────────────

function loadLibraries(): ArticleLibrary[] {
  try { return JSON.parse(localStorage.getItem('labos_article_libraries') || '[]'); } catch { return []; }
}
function saveLibraries(libs: ArticleLibrary[]) {
  localStorage.setItem('labos_article_libraries', JSON.stringify(libs));
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function NoveltyBadge({ score }: { score: number }) {
  if (!score) {
    return (
      <span title="The model did not provide a novelty estimate" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'rgba(107,114,128,0.15)', color: 'var(--text-muted)', border: '1px solid rgba(107,114,128,0.3)', borderRadius: 20, padding: '2px 10px', fontSize: 11, fontWeight: 700 }}>
        Novelty not scored
      </span>
    );
  }
  const color = score >= 9 ? '#22c55e' : score >= 7 ? '#f59e0b' : '#6366f1';
  const label = score >= 9 ? 'High Novelty' : score >= 7 ? 'Novel' : 'Incremental';
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: `${color}20`, color, border: `1px solid ${color}40`, borderRadius: 20, padding: '2px 10px', fontSize: 11, fontWeight: 700 }}>
      <EmojiIcon glyph="⭐" /> {score}/10 · {label} (AI estimate)
    </span>
  );
}

function articleToFile(a: Article): LitFile {
  const content = `Title: ${a.title}\nAuthors: ${a.authors}\nJournal: ${a.journal} (${a.year})\nPMID: ${a.pmid || 'N/A'}\nDOI: ${a.doi || 'N/A'}\nURL: ${a.url}\n\nAbstract:\n${a.abstract}`;
  return { id: a.id, filename: `${a.title.slice(0, 60).replace(/[^a-zA-Z0-9 ]/g, '')}.txt`, content, size: `${(content.length / 1024).toFixed(1)} KB` };
}

function downloadText(content: string, filename: string) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.style.display = 'none';
  // Anchor must be in the DOM; revoke AFTER the click has been dispatched.
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 5000);
}

// ─── Star rating (feedback / learning loop) ───────────────────────────────────

function StarRating({ value, onRate }: { value: number; onRate: (n: number) => void }) {
  const [hover, setHover] = useState(0);
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 1 }} title="Rate this hypothesis — the swarm learns from your ratings">
      {[1, 2, 3, 4, 5].map(n => (
        <button key={n} onClick={(e) => { e.stopPropagation(); onRate(n); }}
          onMouseEnter={() => setHover(n)} onMouseLeave={() => setHover(0)}
          style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 16, lineHeight: 1, padding: '0 1px', color: (hover || value) >= n ? 'var(--warn-text)' : 'var(--border)', filter: (hover || value) >= n ? 'none' : 'grayscale(1)' }}>
          ★
        </button>
      ))}
    </span>
  );
}

// ─── Funding landscape visualization (lightweight, no chart dep) ──────────────

function FundingVisualization({ funding }: { funding: FundingResult }) {
  const maxAgency = Math.max(1, ...funding.agencies.map(a => a.total));
  const maxGap = Math.max(1, ...funding.gap_analysis.map(g => g.total_funded));
  const AGENCY_COLORS: Record<string, string> = { nih: '#6366f1', nsf: '#0071bc', ukri: '#ec4899', erc: '#14b8a6' };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Summary banner */}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {[
          ['🟢 Unfunded white-space', funding.summary.unfunded, '#22c55e'],
          ['🟡 Underfunded', funding.summary.underfunded, '#f59e0b'],
          ['🛰️ Agencies live', `${funding.summary.agencies_live}/${funding.summary.agencies_total}`, '#6366f1'],
          ['🔬 Gaps analysed', funding.summary.gaps_analyzed, '#0071bc'],
        ].map(([label, val, color]) => (
          <div key={label as string} style={{ flex: '1 1 160px', padding: '12px 14px', background: 'var(--surface)', border: `1px solid ${color}33`, borderRadius: 'var(--r-lg)' }}>
            <div style={{ fontSize: 22, fontWeight: 800, color: color as string }}>{val}</div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{label}</div>
          </div>
        ))}
      </div>

      {/* Agency funding volume */}
      <div className="card">
        <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 12, color: 'var(--text)' }}><EmojiIcon glyph="🏛️" /> Funded Awards by Agency (topic-wide)</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {funding.agencies.map(a => (
            <div key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ width: 130, fontSize: 12, color: 'var(--text-muted)', flexShrink: 0 }}>{a.label}{!a.available && <>{" "}<EmojiIcon glyph="⚠️" /></>}</span>
              <div style={{ flex: 1, background: 'var(--surface2, #f1f5f9)', borderRadius: 'var(--r-sm)', height: 22, overflow: 'hidden', position: 'relative' }}>
                <div style={{ width: `${a.available ? Math.max(2, (a.total / maxAgency) * 100) : 0}%`, height: '100%', background: AGENCY_COLORS[a.id] || 'var(--accent-fill)', borderRadius: 'var(--r-sm)', transition: 'width 0.4s' }} />
                <span style={{ position: 'absolute', right: 8, top: 0, lineHeight: '22px', fontSize: 11, fontWeight: 700, color: 'var(--text)' }}>
                  {a.available ? a.total.toLocaleString() : 'no API'}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Per-gap funding status */}
      <div className="card">
        <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4, color: 'var(--text)' }}><EmojiIcon glyph="🎯" /> Gap Funding Status</div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 14 }}>
          Fewer existing awards = more white-space for a fundable proposal. <EmojiIcon glyph="🟢" /> unfunded ·  <EmojiIcon glyph="🟡" /> underfunded · <EmojiIcon glyph="🔴" /> crowded.
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {funding.gap_analysis.map((g, i) => {
            const meta = FUNDING_STATUS_META[g.status];
            return (
              <div key={i} style={{ padding: '12px 14px', background: meta.bg, border: `1px solid ${meta.color}33`, borderRadius: 'var(--r-lg)' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 8 }}>
                  <span style={{ fontSize: 13 }}><EmojiIcon glyph={meta.icon} /></span>
                  <span style={{ flex: 1, fontSize: 13, lineHeight: 1.5, color: 'var(--text)' }}>{g.gap}</span>
                  <span style={{ flexShrink: 0, background: meta.color, color: '#fff', borderRadius: 'var(--r-sm)', padding: '2px 8px', fontSize: 10, fontWeight: 800 }}>{meta.label}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div style={{ flex: 1, background: 'var(--surface2, #f1f5f9)', borderRadius: 'var(--r-sm)', height: 14, overflow: 'hidden' }}>
                    <div style={{ width: `${Math.min(100, (g.total_funded / maxGap) * 100)}%`, height: '100%', background: meta.color, opacity: 0.8 }} />
                  </div>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                    {g.total_funded} award{g.total_funded !== 1 ? 's' : ''}
                    {' · '}
                    {Object.entries(g.counts).filter(([, c]) => c != null).map(([k, c]) => `${k.toUpperCase()}:${c}`).join(' ')}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ─── Atomic notes export (Zettelkasten markdown) ──────────────────────────────

function buildAtomicNotes(result: SynthesisResult, funding: FundingResult | null, topic: string, disease: string, grantType: string): string {
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
  const tag = `#${slug(disease || topic) || 'research'}`;
  const stamp = new Date().toISOString().slice(0, 10);
  const fundingFor = (text: string): GapFunding | undefined =>
    funding?.gap_analysis.find(g => g.gap === text);
  const notes: string[] = [];

  notes.push(
    `---\nid: ${stamp}-MOC-${slug(topic)}\ntype: map-of-content\ntags: [${tag}, research-swarm, grant]\ntopic: "${topic}"\ndisease: "${disease || 'n/a'}"\ngrant: "${grantType}"\nmodel: "${result.model_label || result.source}"\n---\n\n` +
    `# 🗺️ MOC — ${topic}\n\n${result.field_overview}\n\n` +
    `## Linked notes\n` +
    result.novel_hypotheses.map((_, i) => `- [[${stamp}-H${i + 1}-${slug(topic)}]]`).join('\n') + '\n\n' +
    `## Latest field intelligence\n${result.web_context || '—'}\n`
  );

  result.novel_hypotheses.forEach((h, i) => {
    notes.push(
      `---\nid: ${stamp}-H${i + 1}-${slug(topic)}\ntype: hypothesis\ntags: [${tag}, hypothesis, novelty-${h.novelty_score}]\nnovelty_score: ${h.novelty_score}\n---\n\n` +
      `# 🧬 Hypothesis ${i + 1}\n\n> ${h.hypothesis}\n\n` +
      `**Novelty:** ${h.novelty_score}/10\n\n` +
      `**Rationale:** ${h.rationale}\n\n` +
      `**Supporting evidence:** ${h.supporting_evidence}\n\n` +
      `**Testability:** ${h.testability}\n\n` +
      `**Back-link:** [[${stamp}-MOC-${slug(topic)}]]\n`
    );
  });

  result.research_gaps.forEach((gap, i) => {
    const f = fundingFor(gap);
    const fundLine = f
      ? `**Funding status:** ${FUNDING_STATUS_META[f.status].label} — ${f.total_funded} existing award(s) [${Object.entries(f.counts).filter(([, c]) => c != null).map(([k, c]) => `${k.toUpperCase()}:${c}`).join(', ')}]\n\n`
      : '';
    notes.push(
      `---\nid: ${stamp}-G${i + 1}-${slug(topic)}\ntype: research-gap\ntags: [${tag}, gap${f ? `, ${f.status}` : ''}]\n---\n\n` +
      `# 🕳️ Research Gap ${i + 1}\n\n${gap}\n\n${fundLine}` +
      `**Back-link:** [[${stamp}-MOC-${slug(topic)}]]\n`
    );
  });

  return notes.join('\n\n' + '='.repeat(70) + '\n\n');
}

const STOP_WORDS = new Set(['the','a','an','and','or','of','in','for','to','with','by','on','at','is','are','was','were','that','this','from','as','into','via','using','between','among','after','before','during','through','within','without','against','toward','upon','effect','effects','role','roles','impact','impacts','study','studies','analysis','review','novel','new','patients','patient','cells','cell','gene','genes','protein','proteins','expression','associated','based','cancer','tumor','tumour','therapy','treatment','clinical','human','mouse','model','models','type','high','low','increased','decreased','activity','function','signaling','pathway','data','results','show','showed','identify','identified','report','reported','case','cases','level','levels','group','groups','target','targeting','potential','mechanism','mechanisms','approach']);

function autoGenerateTopic(articles: Article[]): string {
  if (!articles.length) return '';
  const wordCounts: Record<string, number> = {};
  articles.forEach(a => {
    (a.title + ' ' + (a.journal || '')).toLowerCase().replace(/[^a-z\s-]/g, ' ').split(/\s+/).forEach(w => {
      if (w.length > 4 && !STOP_WORDS.has(w)) wordCounts[w] = (wordCounts[w] || 0) + 1;
    });
  });
  return Object.entries(wordCounts).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([w]) => w.replace(/-/g, ' ')).join(' ');
}

// ─── PubMed API ──────────────────────────────────────────────────────────────

const NCBI = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';

// Hard ceiling on how many PMIDs we'll pull from a single PubMed search so a
// huge query can't lock up the browser. Covers typical gene-level result sets.
const PUBMED_MAX = 2000;

async function pubmedSearch(
  query: string,
  opts: { retmax?: number; reldateDays?: number; sort?: string } = {},
): Promise<string[]> {
  const retmax = Math.min(Math.max(opts.retmax ?? 25, 1), PUBMED_MAX);
  const sort = opts.sort || 'relevance';
  let url = `${NCBI}/esearch.fcgi?db=pubmed&term=${encodeURIComponent(query)}&retmax=${retmax}&retmode=json&sort=${encodeURIComponent(sort)}`;
  if (opts.reldateDays && opts.reldateDays > 0) url += `&datetype=pdat&reldate=${opts.reldateDays}`;
  const r = await fetch(url);
  const j = await r.json();
  return j.esearchresult?.idlist || [];
}

async function pubmedSummary(ids: string[]): Promise<Article[]> {
  if (!ids.length) return [];
  const CHUNK = 200; // esummary via GET is reliable up to ~200 ids per request
  const out: Article[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const slice = ids.slice(i, i + CHUNK);
    try {
      const r = await fetch(`${NCBI}/esummary.fcgi?db=pubmed&id=${slice.join(',')}&retmode=json`);
      const j = await r.json();
      const result = j.result || {};
      for (const pmid of (result.uids || slice)) {
        const d = result[pmid] || {};
        const authors = (d.authors || []).slice(0, 3).map((a: any) => a.name).join(', ') + (d.authors?.length > 3 ? ' et al.' : '');
        const doi = (d.articleids || []).find((x: any) => x.idtype === 'doi')?.value || '';
        out.push({ id: `pmid-${pmid}`, pmid, doi, title: d.title || 'Untitled', authors: authors || 'Unknown authors', journal: d.source || '', year: (d.pubdate || '').split(' ')[0] || '', abstract: '', url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` });
      }
    } catch (err) { console.warn(`[PubMed] esummary batch failed (ids ${i}–${i + CHUNK}):`, err); }
  }
  return out;
}

async function pubmedAbstracts(ids: string[]): Promise<Record<string, string>> {
  if (!ids.length) return {};
  const r = await fetch(`${NCBI}/efetch.fcgi?db=pubmed&id=${ids.join(',')}&rettype=abstract&retmode=text`);
  const text = await r.text();
  const map: Record<string, string> = {};
  const blocks = text.split(/\n\n\d+\.\s+/).filter(Boolean);
  ids.forEach((id, i) => { map[id] = blocks[i]?.trim() || text.trim(); });
  return map;
}

async function fetchByDOI(doi: string): Promise<Article | null> {
  try {
    const r = await fetch(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
    const j = await r.json();
    const w = j.message;
    const authors = (w.author || []).slice(0, 3).map((a: any) => `${a.given || ''} ${a.family || ''}`.trim()).join(', ') + (w.author?.length > 3 ? ' et al.' : '');
    return { id: `doi-${doi}`, doi, title: (w.title || ['Untitled'])[0], authors, journal: (w['container-title'] || [''])[0], year: w.published?.['date-parts']?.[0]?.[0]?.toString() || '', abstract: w.abstract?.replace(/<[^>]+>/g, '') || '', url: w.URL || `https://doi.org/${doi}` };
  } catch { return null; }
}

// ─── Europe PMC (peer-reviewed + preprints, full abstracts inline) ─────────────

async function europePmcSearch(query: string, preprintsOnly = false, pageSize = 25): Promise<Article[]> {
  const q = preprintsOnly ? `${query} AND SRC:PPR` : query;
  const size = Math.min(Math.max(pageSize, 1), 1000);
  const r = await fetch(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(q)}&format=json&pageSize=${size}&resultType=core&sort=CITED desc`);
  const j = await r.json();
  const list = j.resultList?.result || [];
  return list.map((d: any): Article => {
    const pmid = d.pmid || '';
    const doi = d.doi || '';
    const isPreprint = d.source === 'PPR';
    const id = pmid ? `pmid-${pmid}` : doi ? `doi-${doi}` : `epmc-${d.id}`;
    const url = doi ? `https://doi.org/${doi}` : pmid ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`
      : `https://europepmc.org/article/${d.source}/${d.id}`;
    return {
      id, pmid: pmid || undefined, doi: doi || undefined,
      title: (isPreprint ? '[Preprint] ' : '') + (d.title || 'Untitled').replace(/<[^>]+>/g, ''),
      authors: d.authorString || 'Unknown authors',
      journal: d.journalInfo?.journal?.title || (isPreprint ? d.bookOrReportDetails?.publisher || 'Preprint Server' : ''),
      year: (d.pubYear || '').toString(),
      abstract: (d.abstractText || '').replace(/<[^>]+>/g, ''),
      url,
    };
  });
}

// ─── Semantic Scholar (AI-ranked relevance, 200M+ corpus) ──────────────────────

async function semanticScholarSearch(query: string, limit = 25): Promise<Article[]> {
  const fields = 'title,authors,year,abstract,venue,externalIds,url,citationCount';
  const lim = Math.min(Math.max(limit, 1), 100); // Semantic Scholar caps at 100/page
  const r = await fetch(`https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(query)}&limit=${lim}&fields=${fields}`);
  if (!r.ok) throw new Error('Semantic Scholar rate-limited');
  const j = await r.json();
  const list = j.data || [];
  return list.map((d: any): Article => {
    const pmid = d.externalIds?.PubMed || '';
    const doi = d.externalIds?.DOI || '';
    const id = pmid ? `pmid-${pmid}` : doi ? `doi-${doi}` : `s2-${d.paperId}`;
    const authors = (d.authors || []).slice(0, 3).map((a: any) => a.name).join(', ') + ((d.authors?.length || 0) > 3 ? ' et al.' : '');
    return {
      id, pmid: pmid || undefined, doi: doi || undefined,
      title: d.title || 'Untitled',
      authors: authors || 'Unknown authors',
      journal: d.venue || '',
      year: (d.year || '').toString(),
      abstract: d.abstract || '',
      url: d.url || (doi ? `https://doi.org/${doi}` : pmid ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` : ''),
    };
  });
}

// ─── Pasted-URL parser ───────────────────────────────────────────────────────
// Lets users paste a full search/article URL (PubMed, Europe PMC, Semantic
// Scholar, DOI, bioRxiv) and have the finder extract the query + filters.

type ParsedUrl =
  | { kind: 'pubmed-search'; term: string; retmax?: number; reldateDays?: number; sort?: string }
  | { kind: 'pmid'; ids: string[] }
  | { kind: 'doi'; doi: string }
  | { kind: 'term'; term: string; preprint?: boolean };

// Map PubMed `filter=datesearch.y_N` → reldate in days.
function dateFilterToDays(filterVals: string[]): number | undefined {
  for (const f of filterVals) {
    const m = /datesearch\.y_(\d+)/.exec(f);
    if (m) return parseInt(m[1], 10) * 365;
  }
  return undefined;
}

function parseSearchUrl(raw: string): ParsedUrl | null {
  let text = raw.trim();
  // Accept scheme-less links too — browsers hide "https://" in the address
  // bar, so a copied URL often arrives as "pubmed.ncbi.nlm.nih.gov/?term=…".
  if (!/^https?:\/\//i.test(text)) {
    if (/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/|\?)/i.test(text)) text = 'https://' + text;
    else return null;
  }
  let u: URL;
  try { u = new URL(text); } catch { return null; }
  const host = u.hostname.toLowerCase();
  const params = u.searchParams;

  // DOI links → doi.org/<doi> or any URL carrying a /10.xxxx/ DOI
  if (host.endsWith('doi.org')) {
    const doi = decodeURIComponent(u.pathname.replace(/^\/+/, ''));
    if (doi) return { kind: 'doi', doi };
  }
  const doiInPath = /\/(10\.\d{4,9}\/[^\s?#]+)/.exec(u.pathname + u.search);
  if (doiInPath) return { kind: 'doi', doi: decodeURIComponent(doiInPath[1]) };

  // PubMed
  if (host.includes('pubmed.ncbi.nlm.nih.gov')) {
    // Article page: /<pmid>/
    const pmidPath = /^\/(\d{5,9})\/?$/.exec(u.pathname);
    if (pmidPath) return { kind: 'pmid', ids: [pmidPath[1]] };
    const term = (params.get('term') || '').replace(/\+/g, ' ').trim();
    if (term) {
      const sizeRaw = parseInt(params.get('size') || '', 10);
      const order = params.get('sort_order'); // asc/desc
      const sortField = params.get('sort');    // date, pubdate, etc.
      return {
        kind: 'pubmed-search',
        term,
        retmax: Number.isFinite(sizeRaw) ? sizeRaw : undefined,
        reldateDays: dateFilterToDays(params.getAll('filter')),
        sort: sortField ? (sortField === 'date' || sortField === 'pubdate' ? 'pub_date' : sortField)
          : order === 'asc' ? 'pub_date' : undefined,
      };
    }
  }

  // Europe PMC search/article
  if (host.includes('europepmc.org') || host.includes('ebi.ac.uk')) {
    const term = (params.get('query') || params.get('term') || '').trim();
    if (term) return { kind: 'term', term };
  }

  // Semantic Scholar search
  if (host.includes('semanticscholar.org')) {
    const term = (params.get('q') || params.get('query') || '').trim();
    if (term) return { kind: 'term', term };
  }

  // bioRxiv / medRxiv → treat as preprint term if a search query is present
  if (host.includes('biorxiv.org') || host.includes('medrxiv.org')) {
    const term = (params.get('text') || params.get('query') || '').trim();
    if (term) return { kind: 'term', term, preprint: true };
  }

  // Generic fallback: any URL carrying a recognizable search term
  const generic = (params.get('q') || params.get('query') || params.get('term') || params.get('text') || '')
    .replace(/\+/g, ' ').trim();
  if (generic) return { kind: 'term', term: generic };

  return null;
}

// ─── Library Browse Panel (display-only, state lives in LiteratureFinder) ────

function LibraryBrowse({
  libraries, onLoad, onAddAllToSwarm, onDelete, onRemoveArticle,
}: {
  libraries: ArticleLibrary[];
  onLoad: (articles: Article[]) => void;
  onAddAllToSwarm: (articles: Article[]) => void;
  onDelete: (id: string) => void;
  onRemoveArticle: (libId: string, artId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');

  return (
    <div style={{ position: 'relative' }}>
      <button onClick={() => setOpen(o => !o)} style={{
        padding: '7px 14px', borderRadius: 'var(--r-md)', border: '1px solid var(--border)',
        background: open ? 'var(--accent-fill)' : 'var(--surface)', color: open ? 'white' : 'var(--text)',
        fontWeight: 600, fontSize: 12, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap',
      }}>
        <EmojiIcon glyph="📚" /> Libraries
        {libraries.length > 0 && <span style={{ background: open ? 'rgba(255,255,255,0.25)' : 'var(--accent-fill)', color: 'white', borderRadius: 'var(--r-lg)', padding: '1px 7px', fontSize: 10 }}>{libraries.length}</span>}
      </button>

      {open && (
        <div style={{ position: 'absolute', right: 0, top: 38, zIndex: 300, width: 420, maxHeight: 560, overflowY: 'auto', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-xl)', boxShadow: '0 8px 32px rgba(0,0,0,0.3)', padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--text)' }}><EmojiIcon glyph="📚" /> My Article Libraries</span>
            <button onClick={() => setOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', fontSize: 18 }}>×</button>
          </div>

          {libraries.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-muted)', fontSize: 13 }}>
              No libraries yet.<br />Select articles and click <strong>"<EmojiIcon glyph="💾" /> Save to Library"</strong> to create one.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {libraries.map(lib => (
                <div key={lib.id} style={{ border: `1px solid ${lib.color}40`, borderRadius: 'var(--r-lg)', overflow: 'hidden', background: 'var(--bg)' }}>
                  <div style={{ padding: '10px 12px', borderLeft: `3px solid ${lib.color}`, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13, color: lib.color }}>{lib.name}</div>
                      {lib.description && <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 1 }}>{lib.description}</div>}
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                        {lib.articles.length} article{lib.articles.length !== 1 ? 's' : ''} · {new Date(lib.createdAt).toLocaleDateString()}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                      <button onClick={() => { onAddAllToSwarm(lib.articles); setOpen(false); }} style={{ padding: '4px 12px', background: 'var(--accent-fill)', color: 'white', border: 'none', borderRadius: 'var(--r-sm)', fontWeight: 700, fontSize: 11, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                        <EmojiIcon glyph="🧬" /> Swarm All ({lib.articles.length})
                      </button>
                      <button onClick={() => { onLoad(lib.articles); setOpen(false); }} style={{ padding: '4px 10px', background: `${lib.color}20`, color: lib.color, border: `1px solid ${lib.color}40`, borderRadius: 'var(--r-sm)', fontWeight: 600, fontSize: 11, cursor: 'pointer' }}>
                        ↑ Load
                      </button>
                      {confirmDelete === lib.id ? (
                        <>
                          <button onClick={() => { onDelete(lib.id); setConfirmDelete(null); }} style={{ padding: '4px 8px', background: 'rgba(239,68,68,0.2)', color: 'var(--bad-text)', border: 'none', borderRadius: 'var(--r-sm)', fontSize: 11, cursor: 'pointer', fontWeight: 700 }}>Delete?</button>
                          <button onClick={() => setConfirmDelete(null)} style={{ padding: '4px 8px', background: 'none', border: 'none', cursor: 'pointer', fontSize: 14, color: 'var(--text-muted)' }}>✕</button>
                        </>
                      ) : (
                        <button onClick={() => setConfirmDelete(lib.id)} style={{ padding: '4px 8px', background: 'none', border: 'none', cursor: 'pointer', fontSize: 14, color: 'var(--text-muted)' }}><EmojiIcon glyph="🗑" /></button>
                      )}
                    </div>
                  </div>
                  {lib.articles.length > 0 && (
                    <div style={{ maxHeight: 130, overflowY: 'auto', padding: '4px 8px 8px' }}>
                      {lib.articles.map(art => (
                        <div key={art.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 6px', fontSize: 11, color: 'var(--text-muted)', borderBottom: '1px solid var(--border)' }}>
                          <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><EmojiIcon glyph="📄" /> {art.title}</span>
                          <button onClick={() => onRemoveArticle(lib.id, art.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', fontSize: 14, padding: 0, flexShrink: 0 }}>×</button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Save to Library inline picker ───────────────────────────────────────────

function SaveToLibraryPicker({
  libraries, selectedCount, onSave, onCreateAndSave,
}: {
  libraries: ArticleLibrary[];
  selectedCount: number;
  onSave: (libId: string) => void;
  onCreateAndSave: (name: string, desc: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [saved, setSaved] = useState<string | null>(null);

  const handle = (libId: string) => {
    onSave(libId);
    setSaved(libId);
    setTimeout(() => { setSaved(null); setOpen(false); }, 1200);
  };

  const handleCreate = () => {
    if (!newName.trim()) return;
    onCreateAndSave(newName.trim(), newDesc.trim());
    setNewName(''); setNewDesc('');
    setTimeout(() => setOpen(false), 1200);
  };

  if (selectedCount === 0) return null;

  return (
    <div style={{ position: 'relative' }}>
      <button onClick={() => setOpen(o => !o)} style={{
        padding: '6px 14px', background: open ? 'var(--accent-fill)' : 'color-mix(in srgb, var(--accent) 15%, transparent)',
        color: open ? 'white' : '#818cf8', border: '1px solid color-mix(in srgb, var(--accent-fill) 35%, transparent)',
        borderRadius: 'var(--r-md)', fontWeight: 700, fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap',
      }}>
        <EmojiIcon glyph="💾" /> Save to Library
      </button>

      {open && (
        <div style={{ position: 'absolute', left: 0, top: 36, zIndex: 300, width: 280, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-lg)', boxShadow: '0 6px 24px rgba(0,0,0,0.3)', overflow: 'hidden' }}>
          {/* Existing libraries */}
          {libraries.length > 0 && (
            <div style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
              <div style={{ padding: '4px 12px', fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5 }}>Add to existing library</div>
              {libraries.map(lib => (
                <button key={lib.id} onClick={() => handle(lib.id)} style={{
                  width: '100%', padding: '8px 12px', background: saved === lib.id ? 'rgba(34,197,94,0.1)' : 'transparent',
                  border: 'none', cursor: 'pointer', textAlign: 'left', display: 'flex', alignItems: 'center', gap: 8,
                }}>
                  <span style={{ width: 10, height: 10, borderRadius: '50%', background: lib.color, flexShrink: 0 }} />
                  <span style={{ flex: 1, fontSize: 13, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{lib.name}</span>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)', flexShrink: 0 }}>
                    {saved === lib.id ? '✓ Saved!' : `${lib.articles.length} articles`}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Create new */}
          <div style={{ padding: 10 }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>
              {libraries.length === 0 ? 'Create your first library' : 'Create new library'}
            </div>
            <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="Library name *"
              style={{ width: '100%', padding: '7px 10px', borderRadius: 'var(--r-sm)', border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 12, marginBottom: 5, boxSizing: 'border-box' }} />
            <input value={newDesc} onChange={e => setNewDesc(e.target.value)} placeholder="Description (optional)"
              style={{ width: '100%', padding: '7px 10px', borderRadius: 'var(--r-sm)', border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 12, marginBottom: 8, boxSizing: 'border-box' }} />
            <div style={{ display: 'flex', gap: 6 }}>
              <button onClick={handleCreate} disabled={!newName.trim()} style={{ flex: 1, padding: '7px', background: 'var(--accent-fill)', color: 'white', border: 'none', borderRadius: 'var(--r-sm)', fontWeight: 700, fontSize: 12, cursor: 'pointer', opacity: !newName.trim() ? 0.5 : 1 }}>
                + Create & Save {selectedCount} article{selectedCount !== 1 ? 's' : ''}
              </button>
              <button onClick={() => setOpen(false)} style={{ padding: '7px 10px', background: 'none', border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', cursor: 'pointer', fontSize: 12, color: 'var(--text-muted)' }}>✕</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Literature Finder Panel ─────────────────────────────────────────────────

function LiteratureFinder({ onAddToSwarm }: { onAddToSwarm: (articles: Article[], searchedTopic?: string) => void }) {
  const [source, setSource] = useState<'pubmed' | 'europepmc' | 'preprints' | 'semantic' | 'all'>('all');
  const [query, setQuery] = useState('');
  const mode = detectSearchKind(query);
  const [searching, setSearching] = useState(false);
  const [searchProgress, setSearchProgress] = useState('');
  const [results, setResults] = useState<Article[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [fetchingAbstracts, setFetchingAbstracts] = useState(false);
  const [searchErr, setSearchErr] = useState('');
  const [suggestedTopic, setSuggestedTopic] = useState('');

  // Library state lives here so bulk actions bar can access it
  const [libraries, setLibraries] = useState<ArticleLibrary[]>(loadLibraries);

  const persistLibs = (libs: ArticleLibrary[]) => { setLibraries(libs); saveLibraries(libs); };

  const selectedArticles = results.filter(r => selected.has(r.id));
  const selCount = selected.size;

  const toggleSelect = (id: string) =>
    setSelected(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const doSearch = async () => {
    if (!query.trim()) return;
    setSearching(true); setSearchProgress(''); setResults([]); setSelected(new Set()); setSearchErr(''); setSuggestedTopic('');
    try {
      let articles: Article[] = [];

      // ── Pasted URL? Extract the query/filters and route automatically ──────
      const parsed = parseSearchUrl(query);
      if (parsed) {
        if (parsed.kind === 'doi') {
          const a = await fetchByDOI(parsed.doi);
          articles = a ? [a] : [];
        } else if (parsed.kind === 'pmid') {
          articles = await pubmedSummary(parsed.ids);
        } else if (parsed.kind === 'pubmed-search') {
          // Pull the FULL result set honoring date/sort filters, then enrich.
          setSearchProgress('Searching PubMed…');
          const ids = await pubmedSearch(parsed.term, {
            retmax: PUBMED_MAX, reldateDays: parsed.reldateDays, sort: parsed.sort,
          });
          setSearchProgress(`Found ${ids.length} PMIDs — fetching details…`);
          const [pm, epmc, s2] = await Promise.all([
            pubmedSummary(ids),
            europePmcSearch(parsed.term).catch(() => []),
            semanticScholarSearch(parsed.term).catch(() => []),
          ]);
          setSearchProgress(`Merging ${pm.length + epmc.length + s2.length} results…`);
          const byKey = new Map<string, Article>();
          for (const a of [...pm, ...epmc, ...s2]) {
            const key = a.doi ? `doi:${a.doi.toLowerCase()}` : a.pmid ? `pmid:${a.pmid}` : `t:${a.title.toLowerCase().slice(0, 60)}`;
            const existing = byKey.get(key);
            if (!existing) byKey.set(key, a);
            else if (!existing.abstract && a.abstract) byKey.set(key, { ...existing, abstract: a.abstract });
          }
          articles = Array.from(byKey.values());
        } else { // 'term'
          const [epmc, s2, pmIds] = await Promise.all([
            europePmcSearch(parsed.term, parsed.preprint).catch(() => []),
            parsed.preprint ? Promise.resolve([]) : semanticScholarSearch(parsed.term).catch(() => []),
            parsed.preprint ? Promise.resolve([]) : pubmedSearch(parsed.term).catch(() => []),
          ]);
          const pm = await pubmedSummary(pmIds as string[]).catch(() => []);
          const byKey = new Map<string, Article>();
          for (const a of [...pm, ...epmc, ...(s2 as Article[])]) {
            const key = a.doi ? `doi:${a.doi.toLowerCase()}` : a.pmid ? `pmid:${a.pmid}` : `t:${a.title.toLowerCase().slice(0, 60)}`;
            if (!byKey.has(key)) byKey.set(key, a);
          }
          articles = Array.from(byKey.values());
        }
        if (!articles.length) { setSearchErr('No results found from that link. Check the URL or try keywords.'); return; }
        setResults(articles);
        setSuggestedTopic(autoGenerateTopic(articles));
        return;
      }

      if (mode === 'topic') {
        const q = query.trim();
        const tasks: Promise<Article[]>[] = [];
        const wantPubmed = source === 'pubmed' || source === 'all';
        const wantEpmc = source === 'europepmc' || source === 'all';
        const wantPreprint = source === 'preprints';
        const wantS2 = source === 'semantic' || source === 'all';
        // Fetch a reasonable page from each source — 50 per source gives ~100-150
        // deduplicated results across 3 sources without overwhelming the UI.
        const FETCH = 50;
        if (wantPubmed) tasks.push(pubmedSearch(q, { retmax: FETCH }).then(ids => pubmedSummary(ids)).catch(() => []));
        if (wantEpmc) tasks.push(europePmcSearch(q, false, FETCH).catch(() => []));
        if (wantPreprint) tasks.push(europePmcSearch(q, true, FETCH).catch(() => []));
        if (wantS2) tasks.push(semanticScholarSearch(q, 50).catch(() => []));
        const batches = await Promise.all(tasks);
        // Merge + de-duplicate across sources (prefer entries that already have an abstract)
        const byKey = new Map<string, Article>();
        for (const a of batches.flat()) {
          const key = a.doi ? `doi:${a.doi.toLowerCase()}` : a.pmid ? `pmid:${a.pmid}` : `t:${a.title.toLowerCase().slice(0, 60)}`;
          const existing = byKey.get(key);
          if (!existing) byKey.set(key, a);
          else if (!existing.abstract && a.abstract) byKey.set(key, { ...existing, abstract: a.abstract });
        }
        articles = Array.from(byKey.values());
        if (!articles.length) { setSearchErr('No results found. Try different keywords or another source.'); return; }
      } else if (mode === 'pmid') {
        const ids = query.split(/[\s,;]+/).map(s => s.trim().replace(/^pmid:?/i, '')).filter(Boolean);
        articles = await pubmedSummary(ids);
      } else {
        const dois = query.split(/[\s,;\n]+/).map(s => s.trim().replace(/^doi:?/i, '')).filter(Boolean);
        articles = (await Promise.all(dois.map(fetchByDOI))).filter(Boolean) as Article[];
      }
      setResults(articles);
      setSuggestedTopic(autoGenerateTopic(articles));
    } catch { setSearchErr('Search failed — check your connection.'); }
    finally { setSearching(false); }
  };

  const loadAbstractFor = async (article: Article) => {
    if (article.abstract) { setExpanded(article.id); return; }
    if (article.pmid) {
      setFetchingAbstracts(true);
      const map = await pubmedAbstracts([article.pmid]);
      setResults(prev => prev.map(a => a.pmid === article.pmid ? { ...a, abstract: map[article.pmid] || 'Abstract not available.' } : a));
      setFetchingAbstracts(false);
    }
    setExpanded(article.id);
  };

  const loadSelectedAbstracts = async (arts: Article[]): Promise<Article[]> => {
    const need = arts.filter(a => !a.abstract && a.pmid);
    if (!need.length) return arts;
    setFetchingAbstracts(true);
    const map = await pubmedAbstracts(need.map(a => a.pmid!));
    const enriched = arts.map(a => a.pmid && map[a.pmid] ? { ...a, abstract: map[a.pmid] } : a);
    setResults(prev => prev.map(r => enriched.find(e => e.id === r.id) || r));
    setFetchingAbstracts(false);
    return enriched;
  };

  const handleAddToSwarm = async () => {
    let sel = await loadSelectedAbstracts(selectedArticles);
    onAddToSwarm(sel, mode === 'topic' && !/^https?:\/\//i.test(query.trim()) ? query.trim() : undefined);
  };

  const downloadSelected = async () => {
    let sel = await loadSelectedAbstracts(selectedArticles);
    downloadText(sel.map(a => `${'='.repeat(80)}\nTitle: ${a.title}\nAuthors: ${a.authors}\nJournal: ${a.journal} (${a.year})\nPMID: ${a.pmid || 'N/A'} | DOI: ${a.doi || 'N/A'}\nURL: ${a.url}\n\nAbstract:\n${a.abstract || 'Not available'}\n`).join('\n'), `literature_${Date.now()}.txt`);
  };

  const downloadIds = () => {
    const sel = selectedArticles;
    const lines = sel.map(a => {
      const parts: string[] = [];
      if (a.pmid) parts.push(`PMID:${a.pmid}`);
      if (a.doi) parts.push(`DOI:${a.doi}`);
      parts.push(a.title);
      return parts.join('\t');
    });
    const header = `# ${sel.length} articles exported from LabOS Research AI — ${new Date().toISOString().slice(0, 10)}\n# PMID/DOI\tTitle\n`;
    downloadText(header + lines.join('\n'), `article_ids_${Date.now()}.tsv`);
  };

  const downloadSingle = async (article: Article) => {
    let art = article;
    if (!art.abstract && art.pmid) { const map = await pubmedAbstracts([art.pmid]); art = { ...art, abstract: map[art.pmid] || 'Abstract not available.' }; }
    downloadText(`Title: ${art.title}\nAuthors: ${art.authors}\nJournal: ${art.journal} (${art.year})\nPMID: ${art.pmid || 'N/A'}\nDOI: ${art.doi || 'N/A'}\nURL: ${art.url}\n\nAbstract:\n${art.abstract}`, `${art.title.slice(0, 50).replace(/[^a-zA-Z0-9 ]/g, '')}.txt`);
  };

  // Library operations
  const saveToLibrary = (libId: string) => {
    const sels = results.filter(r => selected.has(r.id));
    persistLibs(libraries.map(lib => {
      if (lib.id !== libId) return lib;
      const existing = new Set(lib.articles.map(a => a.id));
      return { ...lib, articles: [...lib.articles, ...sels.filter(a => !existing.has(a.id))] };
    }));
  };

  const createAndSave = (name: string, desc: string) => {
    const sels = results.filter(r => selected.has(r.id));
    const lib: ArticleLibrary = { id: `lib-${Date.now()}`, name, description: desc, articles: sels, createdAt: new Date().toISOString(), color: LIBRARY_COLORS[libraries.length % LIBRARY_COLORS.length] };
    persistLibs([...libraries, lib]);
  };

  const loadLibrary = (arts: Article[]) => {
    setResults(arts); setSelected(new Set()); setSuggestedTopic(autoGenerateTopic(arts));
  };

  const deleteLibrary = (id: string) => persistLibs(libraries.filter(l => l.id !== id));
  const removeFromLibrary = (libId: string, artId: string) =>
    persistLibs(libraries.map(l => l.id === libId ? { ...l, articles: l.articles.filter(a => a.id !== artId) } : l));

  return (
    <div className="card" style={{ marginBottom: 20, padding: 20 }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
        <span style={{ fontSize: 22 }}><EmojiIcon glyph="🔎" /></span>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--text)' }}>Literature Finder</div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Search PubMed · Europe PMC · Preprints · Semantic Scholar — select and send to AI Swarm</div>
        </div>
        <LibraryBrowse
          libraries={libraries}
          onLoad={loadLibrary}
          onAddAllToSwarm={arts => { onAddToSwarm(arts); }}
          onDelete={deleteLibrary}
          onRemoveArticle={removeFromLibrary}
        />
      </div>

      {/* Search input */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <input value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => e.key === 'Enter' && doSearch()}
          placeholder="Topic, PubMed IDs, DOIs, or paste a search link…"
          style={{ flex: 1, padding: '9px 14px', borderRadius: 'var(--r-md)', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }} />
        {mode === 'topic' && (
          <select value={source} onChange={e => setSource(e.target.value as typeof source)} aria-label="Where to search"
            style={{ padding: '9px 10px', borderRadius: 'var(--r-md)', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }}>
            <option value="all">All sources</option>
            <option value="pubmed">PubMed</option>
            <option value="europepmc">Europe PMC</option>
            <option value="preprints">Preprints (bioRxiv/medRxiv)</option>
            <option value="semantic">Semantic Scholar</option>
          </select>
        )}
        <button onClick={doSearch} disabled={searching || !query.trim()} style={{ padding: '9px 20px', background: 'var(--accent-fill)', color: 'white', border: 'none', borderRadius: 'var(--r-md)', fontWeight: 700, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap', opacity: searching || !query.trim() ? 0.6 : 1 }}>
          {searching ? (searchProgress ? `⏳ ${searchProgress}` : <><EmojiIcon glyph="⏳" />{" Searching…"}</>) : <><EmojiIcon glyph="🔍" />{" Search"}</>}
        </button>
      </div>

      {mode === 'topic' && /^https?:\/\//i.test(query.trim()) && (
        <div style={{ padding: '7px 14px', background: 'rgba(34,197,94,0.1)', borderRadius: 'var(--r-md)', color: 'var(--ok-text)', fontSize: 12, marginBottom: 12 }}>
          <EmojiIcon glyph="🔗" /> Link detected — extracting the search term &amp; filters from the URL.
        </div>
      )}

      {searchErr && <div style={{ padding: '8px 14px', background: 'rgba(239,68,68,0.1)', borderRadius: 'var(--r-md)', color: 'var(--bad-text)', fontSize: 13, marginBottom: 12 }}><EmojiIcon glyph="⚠️" /> {searchErr}</div>}

      {/* Auto-suggested topic */}
      {suggestedTopic && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, padding: '9px 14px', background: 'color-mix(in srgb, var(--accent) 8%, transparent)', border: '1px solid color-mix(in srgb, var(--accent) 20%, transparent)', borderRadius: 'var(--r-md)', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, color: 'var(--accent)', fontWeight: 600 }}><EmojiIcon glyph="✨" /> Auto-detected topic:</span>
          <span style={{ fontSize: 12, color: 'var(--text)', fontStyle: 'italic', flex: 1 }}>{suggestedTopic}</span>
          <button onClick={() => document.dispatchEvent(new CustomEvent('labos:set-topic', { detail: suggestedTopic }))}
            style={{ padding: '4px 12px', background: 'var(--accent-fill)', color: 'white', border: 'none', borderRadius: 'var(--r-sm)', fontWeight: 600, fontSize: 11, cursor: 'pointer' }}>
            Use this topic ↓
          </button>
        </div>
      )}

      {/* Bulk actions bar */}
      {results.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12, padding: '8px 12px', background: 'var(--surface)', borderRadius: 'var(--r-md)', flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer', color: 'var(--text)' }}>
            <input type="checkbox"
              checked={selCount === results.length && results.length > 0}
              onChange={e => setSelected(e.target.checked ? new Set(results.map(r => r.id)) : new Set())}
            />
            {selCount > 0 ? `${selCount} of ${results.length} selected` : `Select all ${results.length} results`}
          </label>

          {selCount > 0 && (
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <button onClick={handleAddToSwarm} disabled={fetchingAbstracts} style={{ padding: '6px 14px', background: 'var(--accent-fill)', color: 'white', border: 'none', borderRadius: 'var(--r-md)', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
                {fetchingAbstracts ? <><EmojiIcon glyph="⏳" />{" Loading…"}</> : <><EmojiIcon glyph="🧬" />{` Add ${selCount} to AI Swarm`}</>}
              </button>

              {/* ── Save to Library picker ── */}
              <SaveToLibraryPicker libraries={libraries} selectedCount={selCount} onSave={saveToLibrary} onCreateAndSave={createAndSave} />

              <button onClick={downloadSelected} disabled={fetchingAbstracts} style={{ padding: '6px 14px', background: 'rgba(34,197,94,0.15)', color: 'var(--ok-text)', border: '1px solid rgba(34,197,94,0.3)', borderRadius: 'var(--r-md)', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
                <EmojiIcon glyph="⬇" /> Download ({selCount})
              </button>
              <button onClick={downloadIds} style={{ padding: '6px 14px', background: 'color-mix(in srgb, var(--accent) 12%, transparent)', color: 'var(--accent)', border: '1px solid color-mix(in srgb, var(--accent) 30%, transparent)', borderRadius: 'var(--r-md)', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
                <EmojiIcon glyph="📋" /> Export IDs
              </button>
            </div>
          )}
        </div>
      )}

      {/* Results list */}
      {results.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 480, overflowY: 'auto' }}>
          {results.map(article => (
            <div key={article.id} style={{
              border: `1px solid ${selected.has(article.id) ? 'color-mix(in srgb, var(--accent) 45%, transparent)' : 'var(--border)'}`,
              borderRadius: 'var(--r-lg)', overflow: 'hidden',
              background: selected.has(article.id) ? 'color-mix(in srgb, var(--accent) 7%, transparent)' : 'var(--surface)',
              transition: 'all 0.15s',
            }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '12px 14px' }}>
                <input type="checkbox" checked={selected.has(article.id)} onChange={() => toggleSelect(article.id)}
                  style={{ marginTop: 3, cursor: 'pointer', flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  {/* Explicit color fixes the invisible text bug */}
                  <div style={{ fontWeight: 600, fontSize: 13, lineHeight: 1.45, marginBottom: 4, color: 'var(--text)' }}>
                    {article.title}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    {article.authors && <span><EmojiIcon glyph="👤" /> {article.authors}</span>}
                    {article.journal && <span><EmojiIcon glyph="📰" /> {article.journal}</span>}
                    {article.year && <span><EmojiIcon glyph="📅" /> {article.year}</span>}
                    {article.pmid && <span style={{ color: 'var(--info-text)' }}>PMID: {article.pmid}</span>}
                    {article.doi && <span style={{ color: 'var(--purple-text)' }}>DOI: {article.doi}</span>}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                  <button onClick={() => expanded === article.id ? setExpanded(null) : loadAbstractFor(article)} style={{ padding: '4px 10px', background: 'none', border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', cursor: 'pointer', fontSize: 11, color: 'var(--text-muted)' }}>
                    {expanded === article.id ? '▲ Hide' : '▼ Abstract'}
                  </button>
                  <a href={article.url} target="_blank" rel="noreferrer" style={{ padding: '4px 10px', background: 'none', border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', fontSize: 11, color: 'var(--info-text)', textDecoration: 'none', display: 'flex', alignItems: 'center' }}><EmojiIcon glyph="↗" /></a>
                  <button onClick={() => downloadSingle(article)} title="Download abstract" style={{ padding: '4px 8px', background: 'none', border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', cursor: 'pointer', fontSize: 12, color: 'var(--text-muted)' }}><EmojiIcon glyph="⬇" /></button>
                </div>
              </div>
              {expanded === article.id && (
                <div style={{ padding: '0 14px 14px', borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                  {article.abstract
                    ? <p style={{ fontSize: 13, lineHeight: 1.7, color: 'var(--text-muted)', margin: 0 }}>{article.abstract}</p>
                    : <span style={{ fontSize: 13, color: 'var(--text-muted)', fontStyle: 'italic' }}>{fetchingAbstracts ? <><EmojiIcon glyph="⏳" />{" Fetching abstract…"}</> : 'Abstract not available.'}</span>}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {!searching && results.length === 0 && !searchErr && (
        <div style={{ textAlign: 'center', padding: '20px', color: 'var(--text-muted)', fontSize: 13 }}>
          Enter a topic, PubMed IDs, or DOIs above and click Search
        </div>
      )}
    </div>
  );
}

// ─── Queue Display — handles 1–100 papers gracefully ─────────────────────────

function QueueDisplay({ files, onRemove, onClear }: { files: LitFile[]; onRemove: (id: string) => void; onClear: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const PREVIEW = 5;
  const shown = expanded ? files : files.slice(0, PREVIEW);
  const hidden = files.length - PREVIEW;
  const large = files.length > 20;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {/* Header bar */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)' }}>
          QUEUED FOR SWARM
        </span>
        <span style={{ background: 'var(--accent-fill)', color: 'white', borderRadius: 'var(--r-lg)', padding: '1px 8px', fontSize: 10, fontWeight: 700 }}>
          {files.length}
        </span>
        {large && (
          <span style={{ fontSize: 10, color: 'var(--warn-text)', fontWeight: 600 }}>
            <EmojiIcon glyph="⚡" /> Large library — content auto-trimmed for AI context
          </span>
        )}
        <button onClick={onClear} style={{ marginLeft: 'auto', padding: '2px 8px', background: 'rgba(239,68,68,0.12)', color: 'var(--bad-text)', border: '1px solid rgba(239,68,68,0.2)', borderRadius: 'var(--r-sm)', cursor: 'pointer', fontSize: 10, fontWeight: 600 }}>
          Clear all
        </button>
      </div>

      {/* File list */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: expanded ? 340 : 'none', overflowY: expanded ? 'auto' : 'visible' }}>
        {shown.map(f => (
          <div key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', background: 'var(--surface)', borderRadius: 7, border: '1px solid var(--border)', fontSize: 12 }}>
            <span style={{ fontSize: 13 }}><EmojiIcon glyph="📄" /></span>
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text)' }}>{f.filename}</span>
            <span style={{ color: 'var(--text-muted)', fontSize: 10, flexShrink: 0 }}>{f.size}</span>
            <button onClick={() => onRemove(f.id)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 14, padding: 0, flexShrink: 0 }}>×</button>
          </div>
        ))}
      </div>

      {/* Show more / less */}
      {files.length > PREVIEW && (
        <button onClick={() => setExpanded(e => !e)} style={{ padding: '5px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 7, cursor: 'pointer', fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>
          {expanded ? '▲ Show fewer' : `▼ Show all ${files.length} papers (${hidden} more)`}
        </button>
      )}

      {/* Download */}
      <button onClick={() => downloadText(files.map(f => `${'='.repeat(60)}\n${f.filename}\n${'='.repeat(60)}\n${f.content}\n`).join('\n'), `all_${files.length}_articles.txt`)}
        style={{ padding: '5px 12px', background: 'rgba(34,197,94,0.12)', color: 'var(--ok-text)', border: '1px solid rgba(34,197,94,0.25)', borderRadius: 7, cursor: 'pointer', fontSize: 11, fontWeight: 600 }}>
        <EmojiIcon glyph="⬇" /> Download all {files.length} queued papers
      </button>
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

interface Props {
  onSendToGrant: (sections: Record<string, string>, topic: string) => void;
}

export default function ResearchAITab({ onSendToGrant }: Props) {
  const [files, setFiles] = useState<LitFile[]>([]);
  const [pasteText, setPasteText] = useState('');
  const [topic, setTopic] = useState('');
  const [disease, setDisease] = useState('');
  const [grantType, setGrantType] = useState('NIH R01 (Standard Research Project)');
  const [model, setModel] = useState('auto');
  const [extraContext, setExtraContext] = useState('');
  // Which AI the backend can use right now (null while loading).
  const [ai, setAi] = useState<Record<string, string | boolean | null> | null>(null);
  useEffect(() => { grantsApi.aiProviders().then(r => setAi(r.data)).catch(() => setAi({})); }, []);
  const modelChoices = [
    SWARM_MODELS[0],
    ...SWARM_MODELS.slice(1).filter(m => ai?.[m.id]),
    ...(ai?.ollama ? [{ id: 'ollama', label: `Local model (${ai.ollama})`, desc: 'Runs on this computer; nothing leaves it. Slower, and a little less polished.' }] : []),
  ];
  const aiReady = modelChoices.length > 1;
  const [dragging, setDragging] = useState(false);

  const [running, setRunning] = useState(false);
  const [currentStage, setCurrentStage] = useState(-1);
  const [result, setResult] = useState<SynthesisResult | null>(null);
  const [error, setError] = useState('');

  // Funding intelligence + feedback/learning loop
  const [agencies, setAgencies] = useState<string[]>(['nih', 'nsf', 'ukri', 'erc']);
  const [funding, setFunding] = useState<FundingResult | null>(null);
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [prefStats, setPrefStats] = useState<{ total_rated: number; avg_rating: number }>({ total_rated: 0, avg_rating: 0 });

  useEffect(() => {
    swarmFeedbackApi.myRatings().then(r => setRatings(r.data.ratings || {})).catch(() => {});
    swarmFeedbackApi.preferences().then(r => setPrefStats({ total_rated: r.data.total_rated || 0, avg_rating: r.data.avg_rating || 0 })).catch(() => {});
  }, []);

  const rateHypothesis = async (h: HypothesisItem, n: number) => {
    setRatings(prev => ({ ...prev, [h.hypothesis]: n }));
    const isUnfunded = funding?.gap_analysis.some(g => g.status === 'unfunded' && (g.gap.includes(h.hypothesis.slice(0, 20)) || h.supporting_evidence?.includes(g.gap.slice(0, 20)))) || false;
    try {
      await swarmFeedbackApi.rate({ topic, disease, hypothesis: h.hypothesis, rationale: h.rationale, rating: n, novelty_score: h.novelty_score, unfunded: isUnfunded });
      const p = await swarmFeedbackApi.preferences();
      setPrefStats({ total_rated: p.data.total_rated || 0, avg_rating: p.data.avg_rating || 0 });
    } catch { /* non-blocking */ }
  };

  const [expandedPaper, setExpandedPaper] = useState<number | null>(null);
  const [expandedHyp, setExpandedHyp] = useState<number | null>(0);
  const [activeResultTab, setActiveResultTab] = useState<'overview' | 'hypotheses' | 'funding' | 'aims' | 'grant'>('overview');

  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handler = (e: Event) => { const t = (e as CustomEvent).detail; if (t) setTopic(t); };
    document.addEventListener('labos:set-topic', handler);
    return () => document.removeEventListener('labos:set-topic', handler);
  }, []);

  const addFiles = useCallback(async (incoming: File[]) => {
    const newFiles: LitFile[] = [];
    const problems: string[] = [];
    for (const f of incoming.slice(0, 100)) {
      if (!isSupportedDocument(f.name)) { problems.push(`${f.name}: only PDF, TXT and MD files are supported`); continue; }
      try {
        const doc = await readDocumentText(f, MAX_CHARS_PER_FILE);
        if (!doc.text.trim()) {
          problems.push(`${f.name}: no selectable text found (scanned PDF? run OCR first)`);
          continue;
        }
        newFiles.push({ id: `${f.name}-${Date.now()}`, filename: f.name, content: doc.text, size: `${(f.size / 1024).toFixed(0)} KB` });
      } catch (err) {
        problems.push(`${f.name}: ${err instanceof UnsupportedDocumentError ? err.message : 'could not be read'}`);
      }
    }
    setFiles(prev => [...prev, ...newFiles].slice(0, 100));
    setError(problems.join('\n'));
  }, []);

  const handleAddFromSearch = (articles: Article[], searchedTopic?: string) => {
    if (!articles.length) return;
    const newFiles = articles.map(articleToFile);
    setFiles(prev => { const ex = new Set(prev.map(f => f.id)); return [...prev, ...newFiles.filter(f => !ex.has(f.id))].slice(0, 100); });
    if (!topic && articles.length > 0) setTopic(searchedTopic || autoGenerateTopic(articles));
  };

  const runPipeline = async () => {
    const texts = [...files.map(f => ({ filename: f.filename, content: f.content })), ...(pasteText.trim() ? [{ filename: 'Pasted Text', content: pasteText.trim() }] : [])];
    // Papers are optional: with no literature supplied the swarm synthesizes
    // from the model's own knowledge of the field. A topic is always required.
    if (!topic.trim()) { setError('Enter a research topic to launch the swarm (adding papers is optional but improves results).'); return; }

    setError(''); setRunning(true); setResult(null); setFunding(null); setCurrentStage(0);
    const timer = setInterval(() => setCurrentStage(p => p < STAGES.length - 1 ? p + 1 : p), 2200);
    try {
      // Learning loop: inject this user's rated-hypothesis preferences into the prompt.
      let feedback: { liked: string[]; disliked: string[] } | undefined;
      try {
        const pref = await swarmFeedbackApi.preferences();
        if (pref.data.liked?.length || pref.data.disliked?.length) {
          feedback = { liked: pref.data.liked, disliked: pref.data.disliked };
        }
      } catch { /* preferences optional */ }

      const res = await grantsApi.researchSynthesis({ texts, topic: topic.trim(), disease: disease.trim(), grant_type: grantType, extra_context: extraContext.trim(), model, feedback });
      setResult(res.data); setActiveResultTab('overview');

      // Funding gap analysis — cross-check the AI-detected gaps against real grant agencies.
      setCurrentStage(STAGES.length - 1);
      try {
        const gaps: string[] = res.data?.research_gaps ?? [];
        if (gaps.length && agencies.length) {
          const fund = await fundingApi.analyze(topic.trim(), gaps, agencies);
          setFunding(fund.data);
        }
      } catch { /* funding analysis is best-effort */ }

      clearInterval(timer); setCurrentStage(STAGES.length);
    } catch (err: any) {
      clearInterval(timer); setError(err.response?.data?.detail || err?.message || 'Synthesis failed — check backend connection.');
    } finally { setRunning(false); }
  };

  const totalSources = files.length + (pasteText.trim() ? 1 : 0);

  return (
    <div style={{ maxWidth: 1100, margin: '0 auto' }}>
      {/* Header */}
      <div style={{ marginBottom: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 6 }}>
          <span style={{ fontSize: 28 }}><EmojiIcon glyph="🧬" /></span>
          <div>
            <h2 style={{ fontSize: 22, fontWeight: 800, margin: 0, color: 'var(--text)' }}>Research AI Swarm</h2>
            <p style={{ color: 'var(--text-muted)', fontSize: 13, margin: 0 }}>Search 4 repositories → multi-model AI synthesises gaps → novel hypotheses → grant-ready content</p>
          </div>
          {result && (() => {
            const isAI = result.source !== 'template';
            const label = result.model_label || (isAI ? result.source : 'No AI');
            return (
              <span style={{ marginLeft: 'auto', background: isAI ? 'color-mix(in srgb, var(--accent) 15%, transparent)' : 'rgba(34,197,94,0.12)', color: isAI ? 'var(--accent)' : 'var(--ok-text)', border: `1px solid ${isAI ? 'color-mix(in srgb, var(--accent) 25%, transparent)' : '#22c55e40'}`, borderRadius: 20, padding: '4px 12px', fontSize: 11, fontWeight: 700 }}>
                {isAI ? `⚡ ${label} Powered` : <><EmojiIcon glyph="⚠️" />{" No AI — extracted text only"}</>}
              </span>
            );
          })()}
        </div>
      </div>

      {!running && !result && (
        <>
          {/* Step 1: papers */}
          <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 8px', color: 'var(--text)' }}>1. Find papers <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>(optional)</span></h3>
          <LiteratureFinder onAddToSwarm={handleAddFromSearch} />

          <details style={{ marginBottom: 16 }}>
            <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>Add your own papers: upload files or paste text</summary>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16, marginTop: 10 }}>
              <div className="card"
                onDragOver={e => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={e => { e.preventDefault(); setDragging(false); addFiles(Array.from(e.dataTransfer.files)); }}
                onClick={() => fileRef.current?.click()}
                role="button" tabIndex={0} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') fileRef.current?.click(); }}
                style={{ border: `2px dashed ${dragging ? 'var(--accent)' : 'var(--border)'}`, borderRadius: 'var(--r-xl)', padding: 20, textAlign: 'center', cursor: 'pointer' }}>
                <div style={{ fontSize: 28, marginBottom: 6 }}><EmojiIcon glyph="📄" /></div>
                <div style={{ fontWeight: 600, marginBottom: 2, fontSize: 14, color: 'var(--text)' }}>Drop files here, or click to choose</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>PDF, TXT, MD (up to 20 papers)</div>
                <input ref={fileRef} type="file" multiple accept=".pdf,.txt,.md" style={{ display: 'none' }} onChange={e => { if (e.target.files) addFiles(Array.from(e.target.files)); }} />
              </div>
              <div>
                <label htmlFor="swarm-paste" style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>OR PASTE TEXT / ABSTRACTS</label>
                <textarea id="swarm-paste" value={pasteText} onChange={e => setPasteText(e.target.value)} placeholder="Paste full text or abstracts from several papers…"
                  style={{ width: '100%', minHeight: 100, padding: 10, borderRadius: 'var(--r-md)', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, resize: 'vertical', boxSizing: 'border-box' }} />
              </div>
            </div>
          </details>

          {files.length > 0 && (
            <div style={{ marginBottom: 16 }}>
              <QueueDisplay files={files} onRemove={id => setFiles(p => p.filter(x => x.id !== id))} onClear={() => setFiles([])} />
            </div>
          )}

          {/* Step 2: project */}
          <h3 style={{ fontSize: 14, fontWeight: 700, margin: '8px 0', color: 'var(--text)' }}>2. Your project</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12, marginBottom: 16 }}>
            <div>
              <label htmlFor="swarm-topic" style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>RESEARCH TOPIC *</label>
              <input id="swarm-topic" value={topic} onChange={e => setTopic(e.target.value)} placeholder="e.g. CAR-T therapy in GBM" style={{ width: '100%', padding: '8px 12px', borderRadius: 'var(--r-md)', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, boxSizing: 'border-box' }} />
              {topic && <div style={{ fontSize: 10, color: 'var(--accent)', marginTop: 3 }}>Filled in from your search; edit as needed</div>}
            </div>
            <div>
              <label htmlFor="swarm-disease" style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>DISEASE / CONDITION</label>
              <input id="swarm-disease" list="swarm-disease-list" value={disease} onChange={e => setDisease(e.target.value)} placeholder="Start typing, e.g. Glioblastoma" style={{ width: '100%', padding: '8px 12px', borderRadius: 'var(--r-md)', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, boxSizing: 'border-box' }} />
              <datalist id="swarm-disease-list">{[...new Set(DISEASES.flatMap(g => g.items))].map(item => <option key={item} value={item} />)}</datalist>
            </div>
            <div>
              <label htmlFor="swarm-grant" style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>GRANT TYPE</label>
              <select id="swarm-grant" value={grantType} onChange={e => setGrantType(e.target.value)} style={{ width: '100%', padding: '8px 12px', borderRadius: 'var(--r-md)', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, boxSizing: 'border-box' }}>
                {GRANT_TYPES.map(({ group, items }) => (
                  <optgroup key={group} label={group}>
                    {items.map(item => <option key={item} value={item}>{item}</option>)}
                  </optgroup>
                ))}
              </select>
            </div>
          </div>

          {/* Settings most people never change */}
          <details style={{ marginBottom: 16 }}>
            <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
              Options <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>({modelChoices.find(m => m.id === model)?.label ?? 'Auto'} · {agencies.length} funding agenc{agencies.length === 1 ? 'y' : 'ies'})</span>
            </summary>
            <div style={{ display: 'grid', gap: 12, marginTop: 10, maxWidth: 640 }}>
              {modelChoices.length > 1 && (
                <div>
                  <label htmlFor="swarm-model" style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>AI MODEL</label>
                  <select id="swarm-model" value={model} onChange={e => setModel(e.target.value)} style={{ width: '100%', padding: '8px 12px', borderRadius: 'var(--r-md)', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, boxSizing: 'border-box' }}>
                    {modelChoices.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
                  </select>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 3 }}>{modelChoices.find(m => m.id === model)?.desc}</div>
                </div>
              )}
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>FUNDING AGENCIES TO CHECK FOR UNFUNDED GAPS</label>
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                  {FUNDING_AGENCIES.map(a => {
                    const on = agencies.includes(a.id);
                    return (
                      <button key={a.id} type="button" aria-pressed={on} onClick={() => setAgencies(p => on ? p.filter(x => x !== a.id) : [...p, a.id])}
                        style={{ padding: '5px 11px', borderRadius: 20, border: '1px solid', cursor: 'pointer', fontSize: 11, fontWeight: 600,
                          borderColor: on ? 'var(--accent)' : 'var(--border)', background: on ? 'color-mix(in srgb, var(--accent) 12%, transparent)' : 'transparent', color: on ? 'var(--accent)' : 'var(--text-muted)' }}>
                        {on ? '✓ ' : ''}{a.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label htmlFor="swarm-extra" style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 4 }}>EXTRA CONTEXT</label>
                <input id="swarm-extra" value={extraContext} onChange={e => setExtraContext(e.target.value)} placeholder="Lab expertise, preliminary data, PI background…" style={{ width: '100%', padding: '8px 12px', borderRadius: 'var(--r-md)', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13, boxSizing: 'border-box' }} />
              </div>
              {prefStats.total_rated > 0 && (
                <div style={{ fontSize: 11, color: 'var(--accent)' }}>
                  <EmojiIcon glyph="🧠" /> Learning from {prefStats.total_rated} hypothesis rating{prefStats.total_rated !== 1 ? 's' : ''} (average {prefStats.avg_rating} stars) in the next run.
                </div>
              )}
            </div>
          </details>
        </>
      )}

      {error && <div style={{ padding: '10px 16px', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: 'var(--r-md)', color: 'var(--bad-text)', marginBottom: 16, fontSize: 13, whiteSpace: 'pre-line' }}><EmojiIcon glyph="⚠️" /> {error}</div>}

      {!running && !result && ai && (
        <div role="status" style={{ padding: '8px 14px', borderRadius: 'var(--r-md)', marginBottom: 12, fontSize: 12,
          background: aiReady ? 'rgba(34,197,94,0.1)' : 'rgba(245,158,11,0.12)', color: aiReady ? 'var(--ok-text)' : 'var(--warn-text)' }}>
          {aiReady
            ? <>AI ready: {modelChoices.slice(1).map(m => m.label).join(', ')}.{!Object.entries(ai).some(([k, v]) => k !== 'ollama' && v) && ' A local model takes a minute or two for a full run.'}</>
            : <>No AI is set up yet, so the swarm can only summarise the text of your papers. It will not write gaps, hypotheses or aims. To turn it on, start Ollama and run <code>./run-local.sh</code>, or add an Anthropic, OpenAI or DeepSeek key to the database.</>}
        </div>
      )}

      {!running && !result && (
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 24 }}>
          <button onClick={runPipeline} style={{ padding: '14px 32px', background: 'var(--accent-fill)', color: 'white', border: 'none', borderRadius: 'var(--r-lg)', fontWeight: 700, fontSize: 15, cursor: 'pointer', boxShadow: '0 4px 16px color-mix(in srgb, var(--accent) 35%, transparent)' }}>
            <EmojiIcon glyph="🚀" /> Launch AI Swarm
          </button>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            <span style={{ color: totalSources > 20 ? 'var(--warn-text)' : 'var(--text-muted)', fontWeight: totalSources > 20 ? 700 : 400 }}>
              {totalSources > 0 ? `${totalSources} paper${totalSources !== 1 ? 's' : ''} ready` : 'Field-knowledge mode (no papers)'}
            </span>
            {totalSources > 20 && <span style={{ color: 'var(--warn-text)' }}> · adaptive batching enabled</span>}
            {disease && <> · <span style={{ color: 'var(--warn-text)' }}>{disease}</span></>}
            {grantType && <> · <span style={{ color: 'var(--accent)' }}>{grantType}</span></>}
          </span>
        </div>
      )}

      {/* Pipeline progress */}
      {running && (
        <div className="card" style={{ padding: 28, marginBottom: 24 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
            <div style={{ width: 20, height: 20, border: '3px solid var(--accent)', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
            <span style={{ fontWeight: 700, fontSize: 16, color: 'var(--text)' }}>AI Swarm Running…</span>
            <span style={{ fontSize: 12, color: totalSources > 20 ? 'var(--warn-text)' : 'var(--text-muted)', fontWeight: totalSources > 20 ? 700 : 400 }}>
              {totalSources} paper{totalSources !== 1 ? 's' : ''}
              {totalSources > 20 && ' · adaptive batching'}
            </span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {STAGES.map((stage, i) => {
              const done = i < currentStage; const active = i === currentStage;
              return (
                <div key={stage.id} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 16px', borderRadius: 'var(--r-lg)', background: done ? 'rgba(34,197,94,0.08)' : active ? 'color-mix(in srgb, var(--accent) 10%, transparent)' : 'var(--surface)', border: `1px solid ${done ? 'rgba(34,197,94,0.25)' : active ? 'color-mix(in srgb, var(--accent) 30%, transparent)' : 'var(--border)'}`, transition: 'all 0.4s' }}>
                  {done ? <span style={{ width: 28, height: 28, background: '#22c55e20', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14 }}>✓</span>
                    : active ? <div style={{ width: 28, height: 28, border: '3px solid var(--accent)', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 0.8s linear infinite', flexShrink: 0 }} />
                    : <span style={{ width: 28, height: 28, background: 'var(--surface2)', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, color: 'var(--text-muted)' }}>{i + 1}</span>}
                  <span style={{ fontSize: 18 }}><EmojiIcon glyph={stage.icon} /></span>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14, color: done ? 'var(--ok-text)' : active ? 'var(--accent)' : 'var(--text-muted)' }}>{stage.label}</div>
                    {active && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{stage.desc}</div>}
                  </div>
                  {active && <div style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--accent)', fontWeight: 600 }}>Running…</div>}
                  {done && <div style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--ok-text)', fontWeight: 600 }}>Done</div>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Results */}
      {result && !running && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
            <div style={{ display: 'flex', gap: 6 }}>
              {(['overview', 'hypotheses', 'funding', 'aims', 'grant'] as const).map(tab => (
                <button key={tab} onClick={() => setActiveResultTab(tab)} style={{ padding: '8px 18px', borderRadius: 'var(--r-md)', border: 'none', cursor: 'pointer', fontWeight: 600, fontSize: 13, background: activeResultTab === tab ? 'var(--accent-fill)' : 'var(--surface)', color: activeResultTab === tab ? 'white' : 'var(--text)' }}>
                  {tab === 'overview' ? <><EmojiIcon glyph="📊" />{" Overview"}</> : tab === 'hypotheses' ? <><EmojiIcon glyph="🧬" />{" Hypotheses"}</> : tab === 'funding' ? <><EmojiIcon glyph="💰" />{` Funding${funding ? ` (${funding.summary.unfunded} unfunded)` : ''}`}</> : tab === 'aims' ? <><EmojiIcon glyph="🎯" />{" Aims"}</> : <><EmojiIcon glyph="✍️" />{" Grant Sections"}</>}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <details className="export-menu">
                <summary>Export</summary>
                <div role="menu">
                  <button type="button" role="menuitem" onClick={async () => {
                  const opts: SwarmExportOptions = {
                    topic, grantType, disease,
                    fieldOverview: result.field_overview,
                    webContext: result.web_context,
                    researchGaps: result.research_gaps,
                    paperSummaries: result.paper_summaries,
                    novelHypotheses: result.novel_hypotheses,
                    specificAims: result.specific_aims,
                    objectives: result.objectives,
                    grantSections: result.grant_sections,
                  };
                  const { exportSwarmDocx } = await import('../lib/exportDocx');
                  await exportSwarmDocx(opts);
                }} className="export-item">Word report (.docx)</button>
                  <button type="button" role="menuitem" onClick={() => downloadText([`RESEARCH AI SWARM — ${topic}\n${'='.repeat(60)}`, `\nFIELD OVERVIEW:\n${result.field_overview}`, `\nRESEARCH GAPS:\n${result.research_gaps.map((g, i) => `${i + 1}. ${g}`).join('\n')}`, `\nNOVEL HYPOTHESES:\n${result.novel_hypotheses.map((h, i) => `${i + 1}. [Score: ${h.novelty_score}/10]\n${h.hypothesis}\nRationale: ${h.rationale}`).join('\n\n')}`, `\nSPECIFIC AIMS:\n${result.specific_aims.map((a, i) => `Aim ${i + 1}: ${a}`).join('\n\n')}`, `\nGRANT SECTIONS:\n${Object.entries(result.grant_sections).map(([k, v]) => `--- ${k.toUpperCase()} ---\n${v}`).join('\n\n')}`].join('\n'), `research_synthesis_${topic.slice(0, 30).replace(/\s+/g, '_')}.txt`)} className="export-item">Text report (.txt)</button>
                  <button type="button" role="menuitem" onClick={() => downloadText(buildAtomicNotes(result, funding, topic, disease, grantType), `atomic_notes_${topic.slice(0, 30).replace(/\s+/g, '_')}.md`)} className="export-item">Atomic notes (.md, Obsidian-ready)</button>
                  <button type="button" role="menuitem" onClick={() => {
                      const lines = result.paper_summaries.map((p, i) => {
                        const id = p.identifier || '';
                        return [id, p.filename].filter(Boolean).join('\t');
                      });
                      downloadText(`# PMIDs / DOIs from synthesis\n` + lines.join('\n'), `synthesis_ids_${Date.now()}.tsv`);
                    }} className="export-item">Paper IDs (.tsv)</button>
                  <button type="button" role="menuitem" onClick={() => {
                      const txt = result.paper_summaries.map((p, i) => {
                        return `${'='.repeat(70)}\n${i + 1}. ${p.filename}\n` +
                          (p.identifier ? `Identifier: ${p.identifier}\n` : '') +
                          `Sample Size: ${p.sample_size || 'Not reported'}\n` +
                          `Race/Ethnicity: ${p.race_ethnicity || 'Not reported'}\n` +
                          `Country: ${p.country || 'Not reported'}\n` +
                          `Methodology: ${p.methodology}\n` +
                          (p.results ? `Results: ${p.results}\n` : '') +
                          `Key Findings: ${p.key_findings}\n` +
                          `Conclusion: ${p.main_conclusion}\n` +
                          `Relevance: ${p.relevance}\n`;
                      }).join('\n');
                      downloadText(txt, `paper_summaries_${Date.now()}.txt`);
                    }} className="export-item">Paper summaries (.txt)</button>
                </div>
              </details>
              
              
              <button onClick={() => { setResult(null); setFunding(null); setCurrentStage(-1); }} style={{ padding: '8px 14px', border: '1px solid var(--border)', borderRadius: 'var(--r-md)', background: 'none', color: 'var(--text)', cursor: 'pointer', fontSize: 13 }}>↺ New Analysis</button>
              <button onClick={() => onSendToGrant(result.grant_sections, topic)} style={{ padding: '8px 20px', background: 'linear-gradient(135deg, #0071bc, #1a4480)', color: 'white', border: 'none', borderRadius: 'var(--r-md)', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}><EmojiIcon glyph="📝" /> Send to Grant Composer</button>
            </div>
          </div>

          {activeResultTab === 'overview' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <div className="card" style={{ gridColumn: '1 / -1' }}>
                <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text)' }}><EmojiIcon glyph="🌍" /> Field Overview <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--text-muted)' }}>{result.paper_summaries.length} papers analysed</span></div>
                <p style={{ color: 'var(--text-muted)', fontSize: 14, lineHeight: 1.6, margin: 0 }}>{result.field_overview}</p>
              </div>
              <div className="card">
                <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text)' }}>
                  <EmojiIcon glyph="🕳️" /> Research Gaps <span style={{ marginLeft: 'auto', background: 'rgba(239,68,68,0.15)', color: 'var(--bad-text)', borderRadius: 'var(--r-lg)', padding: '2px 8px', fontSize: 11, fontWeight: 700 }}>{result.research_gaps.length}</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {result.research_gaps.map((gap, i) => (
                    <div key={i} style={{ display: 'flex', gap: 10, padding: '10px 12px', background: 'rgba(239,68,68,0.05)', borderRadius: 'var(--r-md)', border: '1px solid rgba(239,68,68,0.15)' }}>
                      <span style={{ color: 'var(--bad-text)', fontWeight: 700, fontSize: 12, flexShrink: 0 }}>G{i + 1}</span>
                      <span style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text)' }}>{gap}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="card">
                <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 10, color: 'var(--text)' }}><EmojiIcon glyph="🌐" /> Latest Field Intelligence</div>
                <p style={{ color: 'var(--text-muted)', fontSize: 13, lineHeight: 1.6, margin: 0 }}>{result.web_context}</p>
              </div>
              <div className="card" style={{ gridColumn: '1 / -1' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                  <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--text)' }}><EmojiIcon glyph="📚" /> Paper Summaries ({result.paper_summaries.length})</div>
                  
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {result.paper_summaries.map((p, i) => (
                    <div key={i} style={{ border: '1px solid var(--border)', borderRadius: 'var(--r-lg)', overflow: 'hidden' }}>
                      <button onClick={() => setExpandedPaper(expandedPaper === i ? null : i)} style={{ width: '100%', padding: '12px 16px', background: 'var(--surface)', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left' }}>
                        <span><EmojiIcon glyph="📄" /></span>
                        <span style={{ fontWeight: 600, fontSize: 13, flex: 1, color: 'var(--text)' }}>{p.filename}</span>
                        {p.identifier && <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent)', background: 'color-mix(in srgb, var(--accent) 12%, transparent)', borderRadius: 'var(--r-sm)', padding: '2px 8px', whiteSpace: 'nowrap' }}>{p.identifier}</span>}
                        <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>{expandedPaper === i ? '▲' : '▼'}</span>
                      </button>
                      {expandedPaper === i && (
                        <div style={{ padding: '12px 16px 16px', background: 'var(--bg)' }}>
                          {/* Cohort chips: N, race/ethnicity, country */}
                          {(p.sample_size || p.race_ethnicity || p.country) && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                              {p.sample_size && <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--ok-text)', background: 'rgba(34,197,94,0.12)', border: '1px solid rgba(34,197,94,0.25)', borderRadius: 'var(--r-sm)', padding: '3px 9px' }}><EmojiIcon glyph="👥" /> {p.sample_size}</span>}
                              {p.race_ethnicity && <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--warn-text)', background: 'rgba(245,158,11,0.12)', border: '1px solid rgba(245,158,11,0.25)', borderRadius: 'var(--r-sm)', padding: '3px 9px' }}><EmojiIcon glyph="🧬" /> {p.race_ethnicity}</span>}
                              {p.country && <span style={{ fontSize: 11, fontWeight: 600, color: '#38bdf8', background: 'rgba(56,189,248,0.12)', border: '1px solid rgba(56,189,248,0.25)', borderRadius: 'var(--r-sm)', padding: '3px 9px' }}><EmojiIcon glyph="🌍" /> {p.country}</span>}
                            </div>
                          )}
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                            {([['🔬 Methodology', p.methodology], ['📊 Results', p.results], ['💡 Conclusion', p.main_conclusion], ['🔑 Key Findings', p.key_findings], ['🎯 Relevance', p.relevance]] as [string, string | undefined][])
                              .filter(([, text]) => text && text.trim())
                              .map(([label, text]) => (
                                <div key={label}>
                                  <div style={{ fontWeight: 600, fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>{label}</div>
                                  <div style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text)' }}>{text}</div>
                                </div>
                              ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeResultTab === 'hypotheses' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ padding: '12px 16px', background: 'color-mix(in srgb, var(--accent) 8%, transparent)', borderRadius: 'var(--r-lg)', border: '1px solid color-mix(in srgb, var(--accent) 20%, transparent)', fontSize: 13, color: 'var(--text-muted)' }}>
                <EmojiIcon glyph="🧬" /> <strong>AI-Generated Novel Hypotheses</strong> — Ranked by novelty score. Each addresses identified research gaps and is directly testable.
              </div>
              {result.novel_hypotheses.map((h, i) => (
                <div key={i} className="card" style={{ border: `1px solid ${h.novelty_score >= 9 ? 'rgba(34,197,94,0.25)' : 'color-mix(in srgb, var(--accent) 20%, transparent)'}` }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 12 }}>
                    <span style={{ fontSize: 28, flexShrink: 0 }}>{i === 0 ? <><EmojiIcon glyph="🥇" /></> : i === 1 ? <><EmojiIcon glyph="🥈" /></> : <><EmojiIcon glyph="🥉" /></>}</span>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--text-muted)' }}>HYPOTHESIS {i + 1}</span>
                        <NoveltyBadge score={h.novelty_score} />
                        <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontSize: 10, color: 'var(--text-muted)', fontWeight: 600 }}>RATE:</span>
                          <StarRating value={ratings[h.hypothesis] || 0} onRate={(n) => rateHypothesis(h, n)} />
                        </span>
                      </div>
                      <p style={{ fontWeight: 600, fontSize: 15, lineHeight: 1.6, margin: 0, color: 'var(--text)' }}>{h.hypothesis}</p>
                    </div>
                    <button onClick={() => setExpandedHyp(expandedHyp === i ? null : i)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', fontSize: 18 }}>
                      {expandedHyp === i ? '▲' : '▼'}
                    </button>
                  </div>
                  {expandedHyp === i && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, borderTop: '1px solid var(--border)', paddingTop: 14 }}>
                      {[['📖 Rationale', h.rationale, '#60a5fa'], ['🔬 Supporting Evidence', h.supporting_evidence, '#a78bfa'], ['✅ Testability', h.testability, '#4ade80']].map(([label, text, color]) => (
                        <div key={label as string} style={{ padding: 12, background: 'var(--surface)', borderRadius: 'var(--r-md)' }}>
                          <div style={{ fontWeight: 700, fontSize: 11, color: color as string, marginBottom: 6 }}>{label}</div>
                          <div style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text-muted)' }}>{text}</div>
                        </div>
                      ))}
                      <div style={{ padding: 12, background: 'linear-gradient(135deg, rgba(0,113,188,0.1), color-mix(in srgb, var(--accent) 10%, transparent))', borderRadius: 'var(--r-md)', border: '1px solid rgba(0,113,188,0.2)' }}>
                        <div style={{ fontWeight: 700, fontSize: 11, color: 'var(--info-text)', marginBottom: 6 }}><EmojiIcon glyph="💡" /> USE THIS HYPOTHESIS</div>
                        <button onClick={() => onSendToGrant({ specific_aims: `Central Hypothesis:\n${h.hypothesis}` }, topic)} style={{ padding: '6px 14px', background: '#0071bc', color: 'white', border: 'none', borderRadius: 'var(--r-sm)', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}>→ Send to Grant Composer</button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {activeResultTab === 'funding' && (
            <div>
              <div style={{ padding: '12px 16px', background: 'rgba(34,197,94,0.07)', borderRadius: 'var(--r-lg)', border: '1px solid rgba(34,197,94,0.2)', fontSize: 13, color: 'var(--text-muted)', marginBottom: 16 }}>
                <EmojiIcon glyph="💰" /> <strong>Funding Gap Intelligence</strong> — each AI-detected gap is cross-checked against live grant-agency databases. Gaps with few or zero existing awards are genuine <strong>unfunded white-space</strong> — your strongest case for a new proposal.
              </div>
              {funding ? (
                <FundingVisualization funding={funding} />
              ) : (
                <div className="card" style={{ textAlign: 'center', padding: 32, color: 'var(--text-muted)', fontSize: 14 }}>
                  {agencies.length === 0
                    ? 'No funding agencies selected. Pick at least one agency in the setup panel and re-run.'
                    : 'Funding analysis was not available for this run (agency APIs may be temporarily unreachable). Re-run to retry.'}
                </div>
              )}
            </div>
          )}

          {activeResultTab === 'aims' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <div className="card" style={{ gridColumn: '1 / -1' }}>
                <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 16, color: 'var(--text)' }}><EmojiIcon glyph="🎯" /> Specific Aims (NIH-Style)</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  {result.specific_aims.map((aim, i) => (
                    <div key={i} style={{ display: 'flex', gap: 14, padding: '14px 16px', background: 'var(--surface)', borderRadius: 'var(--r-lg)', border: '1px solid var(--border)' }}>
                      <div style={{ width: 36, height: 36, background: 'var(--accent-fill)', borderRadius: 'var(--r-lg)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontWeight: 800, fontSize: 16, flexShrink: 0 }}>{i + 1}</div>
                      <div style={{ fontSize: 14, lineHeight: 1.7, color: 'var(--text)' }}>{aim}</div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="card">
                <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 14, color: 'var(--text)' }}><EmojiIcon glyph="📋" /> Research Objectives</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {result.objectives.map((obj, i) => (
                    <div key={i} style={{ display: 'flex', gap: 10, padding: '10px 12px', background: 'rgba(0,113,188,0.06)', borderRadius: 'var(--r-md)', border: '1px solid rgba(0,113,188,0.15)' }}>
                      <span style={{ color: 'var(--info-text)', fontWeight: 700, fontSize: 12, flexShrink: 0 }}>O{i + 1}</span>
                      <span style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text)' }}>{obj}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="card">
                <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 12, color: 'var(--text)' }}><EmojiIcon glyph="📊" /> Summary</div>
                {[['Papers Analysed', result.paper_summaries.length, '#6366f1'], ['Gaps Identified', result.research_gaps.length, '#f87171'], ['Novel Hypotheses', result.novel_hypotheses.length, '#22c55e'], ['Specific Aims', result.specific_aims.length, '#0071bc'], ['Objectives', result.objectives.length, '#f59e0b']].map(([label, value, color]) => (
                  <div key={label as string} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
                    <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>{label}</span>
                    <span style={{ fontWeight: 700, color: color as string }}>{value}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeResultTab === 'grant' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              
              {Object.entries(result.grant_sections).map(([key, content]) => (
                <div key={key} className="card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--text)' }}>
                      {key === 'specific_aims' ? <><EmojiIcon glyph="📋" />{" Specific Aims"}</> : key === 'significance' ? <><EmojiIcon glyph="📈" />{" Significance"}</> : key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button onClick={() => navigator.clipboard?.writeText(content as string)} style={{ padding: '4px 10px', border: '1px solid var(--border)', borderRadius: 'var(--r-sm)', background: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 11 }}><EmojiIcon glyph="📋" /> Copy</button>
                      <button onClick={() => downloadText(content as string, `${key}.txt`)} style={{ padding: '4px 10px', border: '1px solid rgba(34,197,94,0.3)', borderRadius: 'var(--r-sm)', background: 'rgba(34,197,94,0.1)', color: 'var(--ok-text)', cursor: 'pointer', fontSize: 11 }}><EmojiIcon glyph="⬇" /> .txt</button>
                    </div>
                  </div>
                  <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, lineHeight: 1.7, color: 'var(--text-muted)', margin: 0, maxHeight: 400, overflowY: 'auto' }}>{content}</pre>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
