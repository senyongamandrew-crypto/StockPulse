import { LocateFixed, Loader2, MapPin, Check } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { BottomSheet } from './BottomSheet';
import { createId } from '../domain/ledger';
import { PRICE_TIER_LABELS } from '../domain/pricing';
import { PRICE_TIERS, type PriceTier, type Shop } from '../types/domain';

interface AddShopSheetProps {
  open: boolean;
  editingShop: Shop | null;
  existingZones: string[];
  nextRouteOrder: number;
  activeDayId: string;
  onClose: () => void;
  onSave: (shop: Shop, isNew: boolean) => Promise<void>;
}

export function AddShopSheet({
  open,
  editingShop,
  existingZones,
  nextRouteOrder,
  activeDayId,
  onClose,
  onSave,
}: AddShopSheetProps) {
  const [name, setName] = useState('');
  const [contactName, setContactName] = useState('');
  const [phone, setPhone] = useState('');
  const [zone, setZone] = useState('');
  const [notes, setNotes] = useState('');
  const [priceTier, setPriceTier] = useState<PriceTier>('wholesale');
  const [creditLimitUgx, setCreditLimitUgx] = useState('0');
  const [openingBalanceUgx, setOpeningBalanceUgx] = useState('0');
  const [paymentTermsDays, setPaymentTermsDays] = useState('7');
  const [tin, setTin] = useState('');
  const [lat, setLat] = useState<string>('');
  const [lng, setLng] = useState<string>('');
  const [accuracy, setAccuracy] = useState<number | undefined>(undefined);
  const [locating, setLocating] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const captureGps = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('GPS geolocation is not available on this device/browser.');
      return;
    }
    setLocating(true);
    setGpsError(null);
    setGpsStatus('Reading device GPS...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(6));
        setLng(pos.coords.longitude.toFixed(6));
        setAccuracy(Math.round(pos.coords.accuracy));
        setGpsStatus(`GPS pinned (±${Math.round(pos.coords.accuracy)} m)`);
        setLocating(false);
      },
      (err) => {
        setLocating(false);
        setGpsStatus(null);
        if (err.code === err.PERMISSION_DENIED) {
          setGpsError('Location permission denied. You can still save the shop or enter coordinates.');
        } else {
          setGpsError('Could not lock GPS signal right now. Try moving outdoors or enter manually.');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );
  }, []);

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    setGpsError(null);
    setGpsStatus(null);
    if (editingShop) {
      setName(editingShop.name);
      setContactName(editingShop.contactName);
      setPhone(editingShop.phone);
      setZone(editingShop.zone);
      setNotes(editingShop.notes);
      setPriceTier(editingShop.priceTier ?? 'wholesale');
      setCreditLimitUgx(String(editingShop.creditLimitUgx ?? 0));
      setOpeningBalanceUgx(String(editingShop.openingBalanceUgx ?? 0));
      setPaymentTermsDays(String(editingShop.paymentTermsDays ?? 7));
      setTin(editingShop.tin ?? '');
      setLat(editingShop.lat !== null ? editingShop.lat.toFixed(6) : '');
      setLng(editingShop.lng !== null ? editingShop.lng.toFixed(6) : '');
      setAccuracy(editingShop.accuracyMeters);
    } else {
      setName('');
      setContactName('');
      setPhone('');
      setZone(existingZones[0] ?? '');
      setNotes('');
      setPriceTier('wholesale');
      setCreditLimitUgx('0');
      setOpeningBalanceUgx('0');
      setPaymentTermsDays('7');
      setTin('');
      setLat('');
      setLng('');
      setAccuracy(undefined);
      // Auto-capture current GPS on opening Add New Shop
      captureGps();
    }
  }, [open, editingShop, existingZones, captureGps]);

  const handleSubmit = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('Shop Name is required.');
      return;
    }

    const parsedLat = lat.trim() === '' ? null : Number(lat);
    const parsedLng = lng.trim() === '' ? null : Number(lng);
    if (
      (parsedLat !== null && (!Number.isFinite(parsedLat) || Math.abs(parsedLat) > 90)) ||
      (parsedLng !== null && (!Number.isFinite(parsedLng) || Math.abs(parsedLng) > 180))
    ) {
      setFormError('Coordinates must be valid latitude (-90..90) and longitude (-180..180).');
      return;
    }
    if ((parsedLat === null) !== (parsedLng === null)) {
      setFormError('Enter both Latitude and Longitude, or leave both blank.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const nowIso = new Date().toISOString();
      const parsedLimit = Math.max(0, Math.round(Number(creditLimitUgx) || 0));
      const parsedOpening = Math.max(0, Math.round(Number(openingBalanceUgx) || 0));
      const parsedTerms = Math.max(0, Math.floor(Number(paymentTermsDays) || 0));
      const shop: Shop = editingShop
        ? {
            ...editingShop,
            name: trimmedName,
            contactName: contactName.trim(),
            phone: phone.trim(),
            zone: zone.trim(),
            notes: notes.trim(),
            priceTier,
            creditLimitUgx: parsedLimit,
            openingBalanceUgx: parsedOpening,
            paymentTermsDays: parsedTerms,
            tin: tin.trim() || undefined,
            lat: parsedLat,
            lng: parsedLng,
            accuracyMeters: accuracy,
            updatedAt: nowIso,
          }
        : {
            id: createId('shop'),
            name: trimmedName,
            contactName: contactName.trim(),
            phone: phone.trim(),
            zone: zone.trim() || 'General Route',
            notes: notes.trim(),
            priceTier,
            creditLimitUgx: parsedLimit,
            openingBalanceUgx: parsedOpening,
            paymentTermsDays: parsedTerms,
            tin: tin.trim() || undefined,
            lat: parsedLat,
            lng: parsedLng,
            accuracyMeters: accuracy,
            routeOrder: nextRouteOrder,
            createdDayId: activeDayId,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
      await onSave(shop, !editingShop);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={editingShop ? 'Edit Shop Profile' : 'Add New Shop'}
      subtitle={
        editingShop
          ? `Route stop #${editingShop.routeOrder}`
          : 'Auto-captures GPS location to pin directly on your route map'
      }
      footer={
        <div className="space-y-2">
          {formError && (
            <p
              role="alert"
              className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-[12px] font-semibold text-danger"
            >
              {formError}
            </p>
          )}
          <div className="grid grid-cols-[1fr_1.6fr] gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[48px] rounded-xl border border-line bg-surface px-4 text-[14px] font-bold text-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSubmit()}
              className="min-h-[48px] rounded-xl bg-accent px-4 text-[14px] font-bold text-surface active:bg-accent-hover disabled:opacity-50"
            >
              {saving ? 'Saving...' : editingShop ? 'Save Changes' : 'Save Shop'}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-3.5">
        {/* GPS Location Capture Card */}
        <div className="rounded-xl border border-line bg-surface-subtle/70 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-ink">
              <MapPin className="h-3.5 w-3.5 text-accent" />
              GPS Coordinates
            </span>
            <button
              type="button"
              onClick={captureGps}
              disabled={locating}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-accent px-3 text-[12px] font-bold text-surface active:bg-accent-hover disabled:opacity-60"
            >
              {locating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LocateFixed className="h-3.5 w-3.5" />
              )}
              Pin Current Location
            </button>
          </div>

          {gpsStatus && (
            <p className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold text-accent">
              <Check className="h-3.5 w-3.5" />
              {gpsStatus}
            </p>
          )}
          {gpsError && (
            <p className="mt-2 rounded-lg border border-warn-border bg-warn-soft px-2.5 py-1.5 text-[11px] font-semibold text-warn">
              {gpsError}
            </p>
          )}

          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor="shop-lat"
                className="mb-1 block text-[10px] font-bold uppercase text-ink-muted"
              >
                Latitude
              </label>
              <input
                id="shop-lat"
                type="number"
                step="any"
                value={lat}
                onChange={(e) => {
                  setLat(e.target.value);
                  setAccuracy(undefined);
                }}
                placeholder="0.347600"
                className="min-h-[42px] w-full rounded-lg border border-line bg-surface px-2.5 text-[13px] font-semibold text-ink tabular-nums focus:border-accent focus:outline-none"
              />
            </div>
            <div>
              <label
                htmlFor="shop-lng"
                className="mb-1 block text-[10px] font-bold uppercase text-ink-muted"
              >
                Longitude
              </label>
              <input
                id="shop-lng"
                type="number"
                step="any"
                value={lng}
                onChange={(e) => {
                  setLng(e.target.value);
                  setAccuracy(undefined);
                }}
                placeholder="32.582500"
                className="min-h-[42px] w-full rounded-lg border border-line bg-surface px-2.5 text-[13px] font-semibold text-ink tabular-nums focus:border-accent focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Shop Name (Required) */}
        <div>
          <label htmlFor="shop-name" className="mb-1 block text-[12px] font-bold text-ink">
            Shop Name <span className="text-danger">*</span>
          </label>
          <input
            id="shop-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Kato Wholesalers"
            className="min-h-[46px] w-full rounded-xl border border-line bg-surface px-3 text-[15px] font-semibold text-ink placeholder:text-ink-muted/75 focus:border-accent focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label htmlFor="shop-contact" className="mb-1 block text-[12px] font-bold text-ink">
              Contact Name
            </label>
            <input
              id="shop-contact"
              type="text"
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              placeholder="Owner / manager"
              className="min-h-[44px] w-full rounded-xl border border-line bg-surface px-3 text-[14px] font-medium text-ink focus:border-accent focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="shop-phone" className="mb-1 block text-[12px] font-bold text-ink">
              Phone Number
            </label>
            <input
              id="shop-phone"
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0772 123456"
              className="min-h-[44px] w-full rounded-xl border border-line bg-surface px-3 text-[14px] font-medium text-ink tabular-nums focus:border-accent focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label htmlFor="shop-zone" className="mb-1 block text-[12px] font-bold text-ink">
            Route / Area Zone
          </label>
          <input
            id="shop-zone"
            type="text"
            list="stockpulse-zone-list"
            value={zone}
            onChange={(e) => setZone(e.target.value)}
            placeholder="e.g. Nakawa Market, Ntinda, Kisaasi"
            className="min-h-[44px] w-full rounded-xl border border-line bg-surface px-3 text-[14px] font-medium text-ink focus:border-accent focus:outline-none"
          />
          {existingZones.length > 0 && (
            <datalist id="stockpulse-zone-list">
              {existingZones.map((z) => (
                <option key={z} value={z} />
              ))}
            </datalist>
          )}
        </div>

        {/* Customer Category Tag & Credit Terms */}
        <section className="space-y-2.5 rounded-xl border border-line bg-surface-subtle/60 p-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-accent">
              Customer Category &amp; Credit Terms
            </p>
            <p className="mt-0.5 text-[10px] text-ink-muted">
              Tag for filtering, reporting, and credit rules only. All customers use the same base Ces/Out prices.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {PRICE_TIERS.map((tier) => (
              <button
                key={tier}
                type="button"
                onClick={() => setPriceTier(tier)}
                className={`min-h-[38px] rounded-lg border px-2 text-[12px] font-bold ${
                  priceTier === tier
                    ? 'border-accent bg-accent text-surface'
                    : 'border-line bg-surface text-ink-secondary'
                }`}
              >
                {PRICE_TIER_LABELS[tier]}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label htmlFor="shop-limit" className="mb-1 block text-[10px] font-bold uppercase text-ink-muted">
                Credit Limit
              </label>
              <input
                id="shop-limit"
                type="number"
                inputMode="numeric"
                min={0}
                value={creditLimitUgx}
                onChange={(e) => setCreditLimitUgx(e.target.value)}
                className="min-h-[40px] w-full rounded-lg border border-line bg-surface px-2 text-[13px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="shop-opening-bal" className="mb-1 block text-[10px] font-bold uppercase text-ink-muted">
                Opening Bal.
              </label>
              <input
                id="shop-opening-bal"
                type="number"
                inputMode="numeric"
                min={0}
                value={openingBalanceUgx}
                onChange={(e) => setOpeningBalanceUgx(e.target.value)}
                className="min-h-[40px] w-full rounded-lg border border-line bg-surface px-2 text-[13px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="shop-terms" className="mb-1 block text-[10px] font-bold uppercase text-ink-muted">
                Terms (Days)
              </label>
              <input
                id="shop-terms"
                type="number"
                inputMode="numeric"
                min={0}
                value={paymentTermsDays}
                onChange={(e) => setPaymentTermsDays(e.target.value)}
                className="min-h-[40px] w-full rounded-lg border border-line bg-surface px-2 text-[13px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="shop-tin" className="mb-1 block text-[10px] font-bold uppercase text-ink-muted">
              Customer TIN (optional — for EFRIS)
            </label>
            <input
              id="shop-tin"
              type="text"
              value={tin}
              onChange={(e) => setTin(e.target.value)}
              placeholder="e.g. 1000123456"
              className="min-h-[38px] w-full rounded-lg border border-line bg-surface px-2.5 text-[12px] font-medium text-ink tabular-nums focus:border-accent focus:outline-none"
            />
          </div>
        </section>

        <div>
          <label htmlFor="shop-notes" className="mb-1 block text-[12px] font-bold text-ink">
            Notes / Landmark
          </label>
          <textarea
            id="shop-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Opposite taxi stage, green gate, prefers morning delivery..."
            className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-[13px] font-medium text-ink focus:border-accent focus:outline-none"
          />
        </div>
      </div>
    </BottomSheet>
  );
}
