'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  ClipboardList, History, LogOut, Loader2, CheckCircle2, Calendar,
  Search, Plus, Package, Boxes, Trash2, Home, Building2,
  AlertTriangle, CloudOff, RefreshCw, Camera, X,
} from 'lucide-react';
import {
  isOfflineMode,
  pendingJobLogCount,
  queueJobLogDraft,
  syncPendingJobLogs,
} from '@/lib/offline-client';
import type { JobLogDraft } from '@/lib/offline-queue';
import {
  createPhotoLocalId,
  pendingPhotoCount,
  queuePhotoFiles,
  syncPendingPhotos,
  uploadPhotosForSavedLog,
} from '@/lib/offline-photo-client';
import { MAX_PHOTOS_PER_LOG, photoLimitMessage, validatePhotoFile } from '@/lib/photo-rules';

interface Employee { id: number; name: string; canManageEmployees: boolean; }
interface ServiceRate { id: number; name: string; description: string | null; defaultRate: string; }
interface ClientRecord { id: number; name: string; address: string | null; propertyType: string; }
interface SuggestionsData {
  customers: string[];
  customerLocations: Record<string, string[]>;
  locationAreas: Record<string, string[]>;
  clients: ClientRecord[];
}
interface MaterialEntry {
  id: string;
  mode: 'none' | 'product' | 'supplies';
  productName: string;
  productVolume: string;
  productUnit: 'oz' | 'gallons';
  supplyItems: { name: string; quantity: string }[];
}

const PEST_PRODUCTS = [
  'Termidor SC','Termidor HE','Termidor Foam','Phantom II','Alpine WSG','Alpine Foam',
  'Temprid FX','Temprid SC','Demand CS','Suspend Polyzone','Suspend SC','Talstar P',
  'Bifen I/T','Cy-Kick CS','Cy-Kick Aerosol','Demon WP','Demon Max',
  'Advion Cockroach Gel','Advion Ant Gel','Advion WDG','Vendetta Plus Gel','InVict Gold Gel',
  'Maxforce FC Magnum','Maxforce Quantum','Maxforce Complete','Avert Dry Flowable',
  'Gentrol IGR','Gentrol Point Source','NyGuard IGR','Precor IGR','Tekko Pro IGR',
  'Crossfire Concentrate','Crossfire Aerosol','Bedlam Plus','Transport Mikron',
  'Cimexa Dust','Delta Dust','Drione Dust','Tempo 1% Dust','D-Fense Dust',
  'Taurus SC','Sentricon Bait','Advance Termite Bait','Contrac Blox','Final Blox',
  'Fastrac Blox','Generation Mini Block','Ditrac All-Weather','Zenprox EC',
  'PT 221L Residual','Stryker Wasp & Hornet','Wasp-Freeze','EcoVia EC','Essentria IC3',
  'Nisus DSV','BorActin Dust','Boracare','Tim-Bor','Altriset','Arilon','Fuse Insecticide',
  'Optigard Ant Gel','Optigard Flex','Tandem','Trelona ATBS','Master Line Bifenthrin',
];
const PEST_SUPPLIES = [
  'Glue Board (Small)','Glue Board (Large)','Snap Trap','Rodent Bait Station',
  'Tamper-Resistant Bait Station','Termite Bait Station','Insect Bait Station',
  'Pheromone Trap','Fly Paper / Strip','Fly Light Trap','Mosquito Trap',
  'Catch-All Trap','Tick Tube','Bed Bug Monitor','Aerosol Applicator Tip',
  'Duster','Granule Spreader',
];

const NEW_OPTION = '__NEW__';
const inputBase = 'w-full h-12 px-3 text-base text-black border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-green-500/50';

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function createBlankEntry(): MaterialEntry {
  return {
    id: Math.random().toString(36).slice(2),
    mode: 'none',
    productName: '',
    productVolume: '',
    productUnit: 'oz',
    supplyItems: [],
  };
}

function FieldNav({ active }: { active: string }) {
  const router = useRouter();
  async function logout() {
    await fetch('/api/field/logout', { method: 'POST' });
    localStorage.removeItem('fieldEmployee');
    router.push('/field');
  }
  return (
    <nav className="fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 z-40">
      <div className="flex items-center justify-around h-16 max-w-lg mx-auto px-4">
        {([
          { href: '/field/log', label: 'Log Job', icon: ClipboardList },
          { href: '/field/schedule', label: 'Schedule', icon: Calendar },
          { href: '/field/history', label: 'History', icon: History },
        ] as const).map(({ href, label, icon: Icon }) => (
          <button key={href} onClick={() => router.push(href)}
            className={`flex flex-col items-center gap-0.5 px-5 py-1 rounded-xl transition-colors ${active === href ? 'text-green-600' : 'text-slate-400'}`}>
            <Icon className="w-5 h-5" /><span className="text-xs font-medium">{label}</span>
          </button>
        ))}
        <button onClick={logout} className="flex flex-col items-center gap-0.5 px-5 py-1 rounded-xl text-slate-400">
          <LogOut className="w-5 h-5" /><span className="text-xs font-medium">Sign Out</span>
        </button>
      </div>
    </nav>
  );
}

function SmartField({
  label, newLabel, options, value, isAddingNew, onSetAddingNew, onChange, placeholder,
}: {
  label: string; newLabel: string; options: string[]; value: string;
  isAddingNew: boolean; onSetAddingNew: (v: boolean) => void;
  onChange: (v: string) => void; placeholder: string;
}) {
  const [newValue, setNewValue] = useState('');

  function setAddingNew(next: boolean) {
    if (!next) setNewValue('');
    onSetAddingNew(next);
  }

  useEffect(() => {
    if (options.length === 0 && !isAddingNew) onSetAddingNew(true);
  }, [options.length, isAddingNew, onSetAddingNew]);

  const hasOptions = options.length > 0;
  const selectVal = options.includes(value) ? value : isAddingNew ? NEW_OPTION : '';

  return (
    <div className="space-y-2">
      <label className="text-sm font-medium text-slate-700">{label}</label>
      {hasOptions && (
        <select
          value={selectVal}
          onChange={e => {
            if (e.target.value === NEW_OPTION) {
              setAddingNew(true);
              setNewValue('');
              onChange('');
            } else {
              setAddingNew(false);
              setNewValue('');
              onChange(e.target.value);
            }
          }}
          className={`${inputBase} pr-8`}
        >
          <option value="" disabled>Select {label.toLowerCase()}</option>
          {options.map(o => <option key={o} value={o}>{o}</option>)}
          <option value={NEW_OPTION}>+ {newLabel}</option>
        </select>
      )}
      {(isAddingNew || !hasOptions) && (
        <input
          type="text"
          value={newValue}
          onChange={e => { setNewValue(e.target.value); onChange(e.target.value); }}
          placeholder={placeholder}
          className={inputBase}
          autoFocus={hasOptions}
        />
      )}
    </div>
  );
}

function MaterialEntryBlock({
  entry,
  index,
  total,
  onChange,
  onRemove,
}: {
  entry: MaterialEntry;
  index: number;
  total: number;
  onChange: (updated: MaterialEntry) => void;
  onRemove: () => void;
}) {
  const [productSearch, setProductSearch] = useState(entry.productName);
  const [showProductDropdown, setShowProductDropdown] = useState(false);
  const [supplySearch, setSupplySearch] = useState('');
  const [showSupplyDropdown, setShowSupplyDropdown] = useState(false);

  const filteredProducts = PEST_PRODUCTS.filter(p =>
    p.toLowerCase().includes(productSearch.toLowerCase())
  );
  const filteredSupplies = PEST_SUPPLIES.filter(s =>
    s.toLowerCase().includes(supplySearch.toLowerCase()) &&
    !entry.supplyItems.find(i => i.name === s)
  );

  function update(patch: Partial<MaterialEntry>) {
    onChange({ ...entry, ...patch });
  }

  return (
    <div className="border border-slate-200 rounded-xl bg-white overflow-hidden">
      {/* Header row */}
      <div className="flex items-center justify-between px-3 pt-3 pb-1">
        <span className="text-xs font-semibold text-slate-400 uppercase tracking-wide">
          {total > 1 ? `Material ${index + 1}` : 'Material'}
        </span>
        {total > 1 && (
          <button
            type="button"
            onClick={onRemove}
            className="text-slate-300 hover:text-red-500 transition-colors p-1"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="px-3 pb-3 space-y-3">
        {/* Mode selector */}
        <div className="grid grid-cols-3 gap-2">
          {(['none', 'product', 'supplies'] as const).map(m => (
            <button
              key={m}
              type="button"
              onClick={() => update({ mode: m })}
              className={`py-2.5 rounded-xl text-sm font-medium border transition-colors ${
                entry.mode === m
                  ? 'bg-green-600 text-white border-green-600'
                  : 'bg-white text-slate-500 border-slate-300 hover:border-green-400'
              }`}
            >
              {m === 'none' ? 'None' : m === 'product' ? 'Product' : 'Supplies'}
            </button>
          ))}
        </div>

        {/* Product UI */}
        {entry.mode === 'product' && (
          <div className="space-y-3 bg-slate-50 rounded-xl p-3 border border-slate-100">
            <div className="space-y-1.5 relative">
              <label className="text-sm font-medium text-slate-700">Product / Solution Name</label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                <input
                  type="text"
                  value={productSearch}
                  onChange={e => {
                    setProductSearch(e.target.value);
                    update({ productName: e.target.value });
                    setShowProductDropdown(true);
                  }}
                  onFocus={() => setShowProductDropdown(true)}
                  onBlur={() => setTimeout(() => setShowProductDropdown(false), 150)}
                  placeholder="Search or enter product..."
                  className="w-full h-11 pl-9 pr-3 text-base text-black border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-green-500/50"
                />
              </div>
              {showProductDropdown && (
                <div className="absolute z-20 w-full bg-white border border-slate-200 rounded-xl shadow-lg max-h-44 overflow-y-auto">
                  {filteredProducts.slice(0, 12).map(p => (
                    <button
                      key={p}
                      type="button"
                      onMouseDown={() => {
                        setProductSearch(p);
                        update({ productName: p });
                        setShowProductDropdown(false);
                      }}
                      className="w-full text-left px-4 py-3 text-sm text-black hover:bg-slate-50"
                    >{p}</button>
                  ))}
                  {productSearch.trim() && !PEST_PRODUCTS.some(p => p.toLowerCase() === productSearch.trim().toLowerCase()) && (
                    <button
                      type="button"
                      onMouseDown={() => {
                        update({ productName: productSearch.trim() });
                        setShowProductDropdown(false);
                      }}
                      className="w-full text-left px-4 py-3 text-sm text-green-600 font-medium hover:bg-green-50 flex items-center gap-2 border-t"
                    >
                      <Plus className="w-4 h-4" /> Add custom: &ldquo;{productSearch.trim()}&rdquo;
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-slate-700">Volume</label>
                <input
                  type="number" min="0" step="0.1" value={entry.productVolume}
                  onChange={e => update({ productVolume: e.target.value })}
                  placeholder="0.0"
                  className="w-full h-11 px-3 text-base text-black text-right border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-green-500/50"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-slate-700">Unit</label>
                <div className="grid grid-cols-2 gap-1.5 h-11">
                  {(['oz', 'gallons'] as const).map(u => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => update({ productUnit: u })}
                      className={`rounded-xl text-sm font-medium border transition-colors ${
                        entry.productUnit === u
                          ? 'bg-green-600 text-white border-green-600'
                          : 'bg-white text-slate-500 border-slate-300'
                      }`}
                    >{u}</button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Supplies UI */}
        {entry.mode === 'supplies' && (
          <div className="space-y-3 bg-slate-50 rounded-xl p-3 border border-slate-100">
            <div className="space-y-1.5 relative">
              <label className="text-sm font-medium text-slate-700">Add Supply</label>
              <div className="relative">
                <Boxes className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                <input
                  type="text"
                  value={supplySearch}
                  onChange={e => { setSupplySearch(e.target.value); setShowSupplyDropdown(true); }}
                  onFocus={() => setShowSupplyDropdown(true)}
                  onBlur={() => setTimeout(() => setShowSupplyDropdown(false), 150)}
                  placeholder="Search or type a supply..."
                  className="w-full h-11 pl-9 pr-3 text-base text-black border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-green-500/50"
                />
              </div>
              {showSupplyDropdown && (
                <div className="absolute z-20 w-full bg-white border border-slate-200 rounded-xl shadow-lg max-h-44 overflow-y-auto">
                  {filteredSupplies.map(s => (
                    <button
                      key={s}
                      type="button"
                      onMouseDown={() => {
                        update({ supplyItems: [...entry.supplyItems, { name: s, quantity: '1' }] });
                        setSupplySearch('');
                        setShowSupplyDropdown(false);
                      }}
                      className="w-full text-left px-4 py-3 text-sm text-black hover:bg-slate-50"
                    >{s}</button>
                  ))}
                  {supplySearch.trim() && !PEST_SUPPLIES.some(s => s.toLowerCase() === supplySearch.trim().toLowerCase()) && (
                    <button
                      type="button"
                      onMouseDown={() => {
                        update({ supplyItems: [...entry.supplyItems, { name: supplySearch.trim(), quantity: '1' }] });
                        setSupplySearch('');
                        setShowSupplyDropdown(false);
                      }}
                      className="w-full text-left px-4 py-3 text-sm text-green-600 font-medium hover:bg-green-50 flex items-center gap-2 border-t"
                    >
                      <Plus className="w-4 h-4" /> Add &ldquo;{supplySearch.trim()}&rdquo;
                    </button>
                  )}
                </div>
              )}
            </div>
            {entry.supplyItems.map((item, idx) => (
              <div key={idx} className="flex items-center gap-2 bg-white rounded-xl border border-slate-200 p-2">
                <span className="flex-1 text-sm font-medium text-black">{item.name}</span>
                <label className="text-xs text-slate-400">Qty:</label>
                <input
                  type="number" min="1" value={item.quantity}
                  onChange={e => update({
                    supplyItems: entry.supplyItems.map((it, i) =>
                      i === idx ? { ...it, quantity: e.target.value } : it
                    ),
                  })}
                  className="w-14 h-8 px-2 text-sm text-right text-black border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-green-500/50"
                />
                <button
                  type="button"
                  onClick={() => update({ supplyItems: entry.supplyItems.filter((_, i) => i !== idx) })}
                  className="p-1 text-slate-400 hover:text-red-500"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default function FieldLogPage() {
  const router = useRouter();
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [suggestions, setSuggestions] = useState<SuggestionsData>({ customers: [], customerLocations: {}, locationAreas: {}, clients: [] });
  const [serviceRates, setServiceRates] = useState<ServiceRate[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const [customerName, setCustomerName] = useState('');
  const [customerAddingNew, setCustomerAddingNew] = useState(false);
  const [newCustomerAddress, setNewCustomerAddress] = useState('');
  const [propertyType, setPropertyType] = useState<'residential' | 'commercial'>('residential');

  const [siteLocation, setSiteLocation] = useState('');
  const [locationAddingNew, setLocationAddingNew] = useState(false);
  const [siteAddress, setSiteAddress] = useState('');

  const [servicedArea, setServicedArea] = useState('');
  const [areaAddingNew, setAreaAddingNew] = useState(false);

  const [workPerformed, setWorkPerformed] = useState('');
  const [jobDate, setJobDate] = useState(new Date().toISOString().split('T')[0]);

  const [selectedRateId, setSelectedRateId] = useState<number | null>(null);
  const [amount, setAmount] = useState('');
  const [rateSearch, setRateSearch] = useState('');
  const [showRateDropdown, setShowRateDropdown] = useState(false);

  const [materialEntries, setMaterialEntries] = useState<MaterialEntry[]>([createBlankEntry()]);

  const [offline, setOffline] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [pendingPhotos, setPendingPhotos] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState('');
  const [savedOffline, setSavedOffline] = useState(false);
  const [photoDrafts, setPhotoDrafts] = useState<Array<{ id: string; file: File; preview: string; caption: string }>>([]);
  const [photoError, setPhotoError] = useState('');
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const syncingRef = useRef(false);

  const refreshPendingCount = useCallback(async (employeeId: number | null) => {
    try {
      const [logs, photos] = await Promise.all([
        pendingJobLogCount(employeeId),
        pendingPhotoCount(employeeId),
      ]);
      setPendingCount(logs);
      setPendingPhotos(photos);
    } catch {
      setPendingCount(0);
      setPendingPhotos(0);
    }
  }, []);

  const runSync = useCallback(async (employeeId: number | null) => {
    if (syncingRef.current) return;
    if (isOfflineMode()) {
      setSyncNotice('No connection yet. Saved job logs will send when you are back online.');
      return;
    }
    syncingRef.current = true;
    setSyncing(true);
    setSyncNotice('');
    try {
      const summary = await syncPendingJobLogs(employeeId);
      // Photos can only go after their job log exists, so they run second.
      const photos = await syncPendingPhotos(employeeId);
      await refreshPendingCount(employeeId);
      const sent = summary.created + summary.duplicate;
      const photosSent = photos.uploaded;
      if (summary.failed > 0) {
        setSyncNotice(summary.errors[0] || 'Some job logs could not be sent yet. They stay on this device.');
      } else if (photos.failed > 0) {
        setSyncNotice(photos.errors[0] || 'The job logs were sent, but some photos could not be sent yet.');
      } else if (sent > 0 || photosSent > 0) {
        const parts: string[] = [];
        if (sent > 0) parts.push(`${sent} job log${sent === 1 ? '' : 's'}`);
        if (photosSent > 0) parts.push(`${photosSent} photo${photosSent === 1 ? '' : 's'}`);
        setSyncNotice(`${parts.join(' and ')} sent to the office.`);
      }
    } catch {
      setSyncNotice('Could not reach the office. The job logs stay on this device.');
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [refreshPendingCount]);

  useEffect(() => {
    const stored = localStorage.getItem('fieldEmployee');
    if (!stored) { router.push('/field'); return; }
    const parsedEmployee = JSON.parse(stored) as Employee;
    queueMicrotask(() => {
      setEmployee(parsedEmployee);
      void refreshPendingCount(parsedEmployee.id);
    });
    fetch('/api/field/suggestions').then(r => r.json()).then(d => { if (d.success) setSuggestions(d); }).catch(() => {});
    fetch('/api/field/service-rates').then(r => r.json()).then(d => { if (d.success) setServiceRates(d.rates); }).catch(() => {});
    queueMicrotask(() => setOffline(isOfflineMode()));
  }, [router, refreshPendingCount]);

  useEffect(() => {
    function handleConnectionChange() {
      const nowOffline = isOfflineMode();
      setOffline(nowOffline);
      if (!nowOffline) void runSync(employee?.id ?? null);
    }
    window.addEventListener('online', handleConnectionChange);
    window.addEventListener('offline', handleConnectionChange);
    return () => {
      window.removeEventListener('online', handleConnectionChange);
      window.removeEventListener('offline', handleConnectionChange);
    };
  }, [employee?.id, runSync]);

  function resetForm() {
    setCustomerName(''); setCustomerAddingNew(false); setNewCustomerAddress('');
    setPropertyType('residential'); setSiteLocation(''); setLocationAddingNew(false);
    setSiteAddress(''); setServicedArea(''); setAreaAddingNew(false);
    setWorkPerformed(''); setSelectedRateId(null); setAmount('');
    setRateSearch(''); setMaterialEntries([createBlankEntry()]);
    setJobDate(new Date().toISOString().split('T')[0]);
    photoDrafts.forEach((draft) => URL.revokeObjectURL(draft.preview));
    setPhotoDrafts([]);
    setPhotoError('');
    if (photoInputRef.current) photoInputRef.current.value = '';
  }

  const locationsForCustomer = customerName
    ? (suggestions.customerLocations[customerName.toLowerCase()] || [])
    : [];
  const areasForLocation = siteLocation
    ? (suggestions.locationAreas[siteLocation.toLowerCase()] || [])
    : [];

  const matchedClient = suggestions.clients.find(c => c.name.toLowerCase() === customerName.toLowerCase());

  function handleCustomerChange(val: string) {
    setCustomerName(val);
    setSiteLocation(''); setServicedArea('');
    setLocationAddingNew(false); setAreaAddingNew(false);
    setNewCustomerAddress(''); setSiteAddress('');
    const mc = suggestions.clients.find(c => c.name.toLowerCase() === val.toLowerCase());
    if (mc) {
      setPropertyType((mc.propertyType as 'residential' | 'commercial') || 'residential');
      setSiteAddress(mc.address || '');
    } else {
      setPropertyType('residential');
    }
  }

  function updateEntry(id: string, updated: MaterialEntry) {
    setMaterialEntries(prev => prev.map(e => e.id === id ? updated : e));
  }
  function removeEntry(id: string) {
    setMaterialEntries(prev => prev.filter(e => e.id !== id));
  }
  function addEntry() {
    setMaterialEntries(prev => [...prev, createBlankEntry()]);
  }

  function buildMaterials() {
    const active = materialEntries
      .filter(e => {
        if (e.mode === 'product') return !!e.productName.trim();
        if (e.mode === 'supplies') return e.supplyItems.filter(i => i.name.trim()).length > 0;
        return false;
      })
      .map(e => {
        if (e.mode === 'product') {
          return {
            type: 'product',
            productName: e.productName.trim(),
            volume: e.productVolume ? parseFloat(e.productVolume) : null,
            unit: e.productUnit,
          };
        }
        return {
          type: 'supplies',
          items: e.supplyItems.filter(i => i.name.trim()).map(i => ({ ...i, name: i.name.trim() })),
        };
      });
    return active.length > 0 ? active : null;
  }

  function addPhotoFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setPhotoError('');
    const accepted: Array<{ id: string; file: File; preview: string; caption: string }> = [];
    let rejected: string | null = null;

    for (const file of Array.from(files)) {
      if (photoDrafts.length + accepted.length >= MAX_PHOTOS_PER_LOG) {
        rejected = photoLimitMessage();
        break;
      }
      const check = validatePhotoFile(file);
      if (!check.ok) {
        rejected = check.issue.message;
        continue;
      }
      accepted.push({
        id: createPhotoLocalId(),
        file,
        preview: URL.createObjectURL(file),
        caption: '',
      });
    }

    if (accepted.length > 0) setPhotoDrafts((prev) => [...prev, ...accepted]);
    if (rejected) setPhotoError(rejected);
    if (photoInputRef.current) photoInputRef.current.value = '';
  }

  function removePhotoDraft(id: string) {
    setPhotoDrafts((prev) => {
      const target = prev.find((draft) => draft.id === id);
      if (target) URL.revokeObjectURL(target.preview);
      return prev.filter((draft) => draft.id !== id);
    });
    setPhotoError('');
  }

  function setPhotoCaption(id: string, caption: string) {
    setPhotoDrafts((prev) => prev.map((draft) => (draft.id === id ? { ...draft, caption } : draft)));
  }

  async function saveOnDevice(draft: JobLogDraft) {
    const record = await queueJobLogDraft(draft, employee?.id ?? null);
    if (photoDrafts.length > 0) {
      const queued = await queuePhotoFiles({
        jobLocalId: record.localId,
        employeeId: employee?.id ?? null,
        photos: photoDrafts.map((photo) => ({ file: photo.file, caption: photo.caption })),
      });
      if (queued.errors.length > 0) setPhotoError(queued.errors[0]);
    }
    setSavedOffline(true);
    setSubmitted(true);
    await refreshPendingCount(employee?.id ?? null);
    setTimeout(() => { setSubmitted(false); resetForm(); }, 4000);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!customerName.trim()) { setError('Customer name is required'); return; }
    if (customerAddingNew && !newCustomerAddress.trim()) { setError('Address is required for new customers'); return; }
    if (!siteLocation.trim()) { setError('Site location is required'); return; }
    if (!servicedArea.trim()) { setError('Serviced area is required'); return; }
    if (!workPerformed.trim()) { setError('Work performed is required'); return; }
    if (!amount.trim()) { setError('Amount is required'); return; }

    const draft: JobLogDraft = {
      customerName: customerName.trim(),
      clientId: matchedClient?.id ?? null,
      siteLocation: siteLocation.trim(),
      siteAddress: siteAddress.trim() || null,
      servicedArea: servicedArea.trim(),
      workPerformed: workPerformed.trim(),
      jobDate,
      serviceRateId: selectedRateId,
      amount,
      materials: buildMaterials(),
      propertyType,
      isNewCustomer: customerAddingNew,
      newCustomerAddress: customerAddingNew ? newCustomerAddress.trim() : null,
    };

    setSubmitting(true); setError(''); setSyncNotice(''); setSavedOffline(false);
    try {
      if (isOfflineMode()) {
        await saveOnDevice(draft);
        return;
      }

      let res: Response;
      try {
        res = await fetch('/api/field/job-logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(draft),
        });
      } catch {
        // The request never reached the office. Keep the technician's work
        // instead of showing a failure they cannot act on.
        await saveOnDevice(draft);
        return;
      }

      const data = await res.json();
      if (!data.success) throw new Error(data.message);

      if (photoDrafts.length > 0 && data.log?.id) {
        const upload = await uploadPhotosForSavedLog({
          jobLocalId: createPhotoLocalId(),
          serverJobLogId: Number(data.log.id),
          employeeId: employee?.id ?? null,
          photos: photoDrafts.map((photo) => ({ file: photo.file, caption: photo.caption })),
        });
        if (upload.queued > 0) {
          setSyncNotice(`${upload.queued} photo${upload.queued === 1 ? '' : 's'} could not be sent yet. ${upload.errors[0] ?? ''}`.trim());
        }
      }

      setSubmitted(true);
      setTimeout(() => { setSubmitted(false); resetForm(); }, 2500);
    } catch (err: unknown) {
      setError(errorMessage(err, 'Failed to submit. Try again.'));
    } finally {
      setSubmitting(false);
    }
  }

  if (!employee) {
    return <div className="fixed inset-0 z-50 bg-slate-50 flex items-center justify-center"><Loader2 className="w-8 h-8 animate-spin text-slate-400" /></div>;
  }

  if (submitted) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-50 flex flex-col items-center justify-center gap-4 p-6">
        {savedOffline ? (
          <CloudOff className="w-20 h-20 text-amber-500" />
        ) : (
          <CheckCircle2 className="w-20 h-20 text-green-500" />
        )}
        <h2 className="text-2xl font-bold text-slate-900">
          {savedOffline ? 'Saved on this device' : 'Job Logged!'}
        </h2>
        <p className="text-slate-500 text-center">
          {savedOffline
            ? 'There is no connection to the office right now. This job log is stored on this device and sends by itself when the connection returns.'
            : 'Your job has been saved successfully.'}
        </p>
        {photoError && <p className="text-sm text-amber-600 text-center max-w-xs">{photoError}</p>}
      </div>
    );
  }

  const filteredRates = serviceRates.filter(r => r.name.toLowerCase().includes(rateSearch.toLowerCase()));

  return (
    <div className="fixed inset-0 z-50 bg-slate-50 flex flex-col overflow-hidden">
      <header className="bg-white border-b border-slate-200 px-4 py-3 shrink-0">
        <div className="flex items-center justify-between max-w-lg mx-auto">
          <div>
            <h1 className="text-base font-bold text-slate-900">Log a Job</h1>
            <p className="text-xs text-slate-500">Hi, {employee.name}</p>
          </div>
          <div className="w-8 h-8 bg-green-100 rounded-lg flex items-center justify-center">
            <ClipboardList className="w-4 h-4 text-green-600" />
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto pb-24">
        {(pendingCount > 0 || pendingPhotos > 0 || offline) && (
          <div className="max-w-lg mx-auto px-4 pt-3">
            <div className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
              offline ? 'bg-slate-100 border-slate-200 text-slate-600' : 'bg-amber-50 border-amber-200 text-amber-800'
            }`}>
              {offline ? (
                <CloudOff className="w-4 h-4 mt-0.5 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              )}
              <div className="flex-1 space-y-0.5">
                <p className="font-medium">
                  {offline
                    ? 'No connection. New job logs and photos are kept on this device.'
                    : `${pendingCount} job log${pendingCount === 1 ? '' : 's'} and ${pendingPhotos} photo${pendingPhotos === 1 ? '' : 's'} waiting to send to the office.`}
                </p>
                {syncNotice && <p>{syncNotice}</p>}
              </div>
              <button
                type="button"
                onClick={() => void runSync(employee?.id ?? null)}
                disabled={syncing}
                className="flex items-center gap-1 rounded-lg bg-white/70 border border-current px-2 py-1 font-medium disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? 'Sending' : 'Send now'}
              </button>
            </div>
          </div>
        )}
        <form onSubmit={handleSubmit} className="max-w-lg mx-auto p-4 space-y-4">
          {error && (
            <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-600">{error}</div>
          )}

          {/* Customer */}
          <SmartField
            label="Customer *"
            newLabel="New Customer"
            options={suggestions.customers}
            value={customerName}
            isAddingNew={customerAddingNew}
            onSetAddingNew={setCustomerAddingNew}
            onChange={handleCustomerChange}
            placeholder="Enter new customer name"
          />

          {/* Property Type */}
          {(customerName.trim() || customerAddingNew) && (
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-slate-700">
                Property Type <span className="text-red-500">*</span>
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setPropertyType('residential')}
                  className={`flex-1 flex items-center justify-center gap-2 px-3 py-3 rounded-xl border-2 text-sm font-medium transition-colors ${
                    propertyType === 'residential' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-300'
                  }`}
                >
                  <Home className="w-4 h-4" /> Residential
                </button>
                <button
                  type="button"
                  onClick={() => setPropertyType('commercial')}
                  className={`flex-1 flex items-center justify-center gap-2 px-3 py-3 rounded-xl border-2 text-sm font-medium transition-colors ${
                    propertyType === 'commercial' ? 'bg-orange-600 text-white border-orange-600' : 'bg-white text-slate-600 border-slate-300'
                  }`}
                >
                  <Building2 className="w-4 h-4" /> Commercial
                </button>
              </div>
            </div>
          )}

          {/* New Customer address */}
          {customerAddingNew && (
            <div className="rounded-xl border-2 border-green-200 bg-green-50 p-4 space-y-2">
              <div className="flex items-center gap-2 mb-1">
                <div className="h-2 w-2 rounded-full bg-green-500" />
                <p className="text-sm font-semibold text-green-700">New Customer</p>
                <span className="text-xs text-slate-500 ml-auto">Saved to client list automatically</span>
              </div>
              <label className="text-sm font-medium text-slate-700">
                Customer Address <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={newCustomerAddress}
                onChange={e => { setNewCustomerAddress(e.target.value); setSiteAddress(e.target.value); }}
                placeholder="Street address, city, state"
                className={inputBase}
              />
              <p className="text-xs text-slate-400">Stored on their client record and used as site address.</p>
            </div>
          )}

          {/* Site Location */}
          <SmartField
            label="Site Location *"
            newLabel="New Site Location"
            options={locationsForCustomer}
            value={siteLocation}
            isAddingNew={locationAddingNew}
            onSetAddingNew={setLocationAddingNew}
            onChange={v => { setSiteLocation(v); setServicedArea(''); setAreaAddingNew(false); }}
            placeholder="Enter new site location"
          />

          {/* Site Address */}
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-slate-700">Site Address <span className="text-xs text-slate-400">(optional)</span></label>
            <input
              type="text"
              value={siteAddress}
              onChange={e => setSiteAddress(e.target.value)}
              placeholder="Enter site address (street, suite, etc.)"
              className={inputBase}
            />
          </div>

          {/* Serviced Area */}
          <SmartField
            label="Serviced Area *"
            newLabel="New Serviced Area"
            options={areasForLocation}
            value={servicedArea}
            isAddingNew={areaAddingNew}
            onSetAddingNew={setAreaAddingNew}
            onChange={setServicedArea}
            placeholder="e.g. Kitchen, Basement, Exterior"
          />

          {/* Work Performed */}
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-slate-700">Work Performed *</label>
            <textarea
              value={workPerformed}
              onChange={e => setWorkPerformed(e.target.value)}
              rows={4}
              placeholder="Describe the work done in detail..."
              className="w-full px-3 py-3 text-base text-black border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-green-500/50 resize-none"
            />
          </div>

          {/* Materials — multi-entry */}
          <div className="space-y-3">
            <label className="text-sm font-medium text-slate-700 flex items-center gap-1.5">
              <Package className="w-4 h-4 text-slate-400" /> Materials Used
            </label>

            {materialEntries.map((entry, index) => (
              <MaterialEntryBlock
                key={entry.id}
                entry={entry}
                index={index}
                total={materialEntries.length}
                onChange={updated => updateEntry(entry.id, updated)}
                onRemove={() => removeEntry(entry.id)}
              />
            ))}

            <button
              type="button"
              onClick={addEntry}
              className="w-full flex items-center justify-center gap-2 h-10 border-2 border-dashed border-slate-300 rounded-xl text-sm font-medium text-slate-500 hover:border-green-400 hover:text-green-600 transition-colors"
            >
              <Plus className="w-4 h-4" /> Add Material
            </button>
          </div>

          {/* Service Type & Amount */}
          <div className="grid grid-cols-5 gap-3">
            <div className="col-span-3 space-y-1.5 relative">
              <label className="text-sm font-medium text-slate-700">Service Type</label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                <input
                  type="text"
                  value={rateSearch}
                  onChange={e => { setRateSearch(e.target.value); setShowRateDropdown(true); }}
                  onFocus={() => setShowRateDropdown(true)}
                  onBlur={() => setTimeout(() => setShowRateDropdown(false), 150)}
                  placeholder="Search service..."
                  className="w-full h-12 pl-9 pr-3 text-base text-black border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-green-500/50"
                />
              </div>
              {showRateDropdown && (
                <div className="absolute z-20 w-full bg-white border border-slate-200 rounded-xl shadow-lg max-h-44 overflow-y-auto">
                  <button type="button" onMouseDown={() => { setSelectedRateId(null); setRateSearch(''); setShowRateDropdown(false); }}
                    className="w-full text-left px-4 py-3 text-sm text-slate-400 hover:bg-slate-50">No service type</button>
                  {filteredRates.map(r => (
                    <button key={r.id} type="button" onMouseDown={() => {
                      setSelectedRateId(r.id); setRateSearch(r.name); setAmount(r.defaultRate); setShowRateDropdown(false);
                    }}
                      className="w-full text-left px-4 py-3 text-sm hover:bg-slate-50 border-t border-slate-50">
                      <div className="flex justify-between">
                        <span className="font-medium text-black">{r.name}</span>
                        <span className="text-slate-400">${r.defaultRate}</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="col-span-2 space-y-1.5">
              <label className="text-sm font-medium text-slate-700">Amount ($)</label>
              <input type="number" min="0" step="0.01" value={amount}
                onChange={e => setAmount(e.target.value)}
                className="w-full h-12 px-3 text-base text-black text-right font-semibold border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-green-500/50" />
            </div>
          </div>

          {/* Job Date */}
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-slate-700">Job Date</label>
            <input type="date" value={jobDate} onChange={e => setJobDate(e.target.value)}
              className="w-full h-12 px-3 text-base text-black border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-green-500/50" />
          </div>

          {/* Photos */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium text-slate-700 flex items-center gap-1.5">
                <Camera className="w-4 h-4 text-slate-400" /> Photos
              </label>
              <span className="text-xs text-slate-400">{photoDrafts.length} of {MAX_PHOTOS_PER_LOG}</span>
            </div>

            {photoDrafts.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                {photoDrafts.map((draft) => (
                  <div key={draft.id} className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="relative">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={draft.preview} alt="Selected job photo" className="w-full h-28 object-cover" />
                      <button
                        type="button"
                        onClick={() => removePhotoDraft(draft.id)}
                        aria-label="Remove photo"
                        className="absolute top-1 right-1 w-7 h-7 rounded-full bg-black/60 text-white flex items-center justify-center"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <input
                      type="text"
                      value={draft.caption}
                      onChange={(e) => setPhotoCaption(draft.id, e.target.value)}
                      placeholder="Caption (optional)"
                      maxLength={200}
                      className="w-full px-2 py-1.5 text-xs text-black border-t border-slate-100 focus:outline-none"
                    />
                  </div>
                ))}
              </div>
            )}

            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              multiple
              capture="environment"
              className="hidden"
              onChange={(e) => addPhotoFiles(e.target.files)}
            />

            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              disabled={photoDrafts.length >= MAX_PHOTOS_PER_LOG}
              className="w-full flex items-center justify-center gap-2 h-11 border-2 border-dashed border-slate-300 rounded-xl text-sm font-medium text-slate-500 hover:border-green-400 hover:text-green-600 transition-colors disabled:opacity-50"
            >
              <Camera className="w-4 h-4" /> Add photo
            </button>
            {photoError && <p className="text-xs text-red-600">{photoError}</p>}
            {offline && photoDrafts.length > 0 && (
              <p className="text-xs text-slate-500">Photos are kept on this device and sent with the job log.</p>
            )}
          </div>

          <button type="submit" disabled={submitting}
            className="w-full h-14 bg-green-600 hover:bg-green-700 text-white font-semibold rounded-xl flex items-center justify-center gap-2 transition-colors disabled:opacity-60 text-base">
            {submitting ? <><Loader2 className="w-5 h-5 animate-spin" /> Submitting…</> : 'Submit Job Log'}
          </button>
        </form>
      </div>

      <FieldNav active="/field/log" />
    </div>
  );
}
