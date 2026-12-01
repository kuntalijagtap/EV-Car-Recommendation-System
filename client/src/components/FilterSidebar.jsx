import React from 'react';
import { Search, RotateCcw, SlidersHorizontal } from 'lucide-react';

export default function FilterSidebar({
  filters,
  metadata,
  onChange,
  onReset,
}) {
  const bodyTypes = Array.isArray(metadata?.bodyTypes) ? metadata.bodyTypes : ['SUV', 'Sedan', 'Hatchback', 'MUV', 'Crossover'];
  const seatCapacities = Array.isArray(metadata?.seatCapacities) ? metadata.seatCapacities : [5];
  const brands = metadata?.brands || [];
  const priceMin = Math.floor(Number(metadata?.price?.min ?? 800000) / 100000) * 100000;
  const priceMax = Math.max(priceMin + 100000, Math.ceil(Number(metadata?.price?.max ?? 8000000) / 100000) * 100000);
  const rangeMin = Math.max(0, Math.floor(Number(metadata?.range?.min ?? 200) / 25) * 25);
  const rangeMax = Math.max(rangeMin + 25, Math.ceil(Number(metadata?.range?.max ?? 700) / 25) * 25);
  const budgetValue = Math.min(priceMax, Math.max(priceMin, Number(filters.maxPrice) || priceMax));
  const minRangeValue = Math.min(rangeMax, Math.max(rangeMin, Number(filters.minRange) || rangeMin));
  const formatBudget = (value) => value >= 10000000 ? `₹${(value / 10000000).toFixed(1)} Cr` : `₹${(value / 100000).toFixed(0)} L`;

  const handleBodyTypeToggle = (type) => {
    const current = filters.bodyType ? filters.bodyType.split(',') : [];
    let updated;
    if (current.includes(type)) {
      updated = current.filter((t) => t !== type);
    } else {
      updated = [...current, type];
    }
    onChange('bodyType', updated.join(','));
  };

  const handleBrandToggle = (brandName) => {
    const current = filters.brand ? filters.brand.split(',') : [];
    let updated;
    if (current.includes(brandName)) {
      updated = current.filter((b) => b !== brandName);
    } else {
      updated = [...current, brandName];
    }
    onChange('brand', updated.join(','));
  };

  const currentBrands = filters.brand ? filters.brand.split(',') : [];
  const currentBodyTypes = filters.bodyType ? filters.bodyType.split(',') : [];

  return (
    <div className="aurora-glass space-y-6 rounded-2xl p-5 text-sm">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-aurora-border pb-3">
        <div className="flex items-center gap-2 font-bold text-aurora-text">
          <SlidersHorizontal className="h-4 w-4 text-aurora-violet" />
          <span>Catalog Filters</span>
        </div>
        <button
          onClick={onReset}
          className="flex items-center gap-1 text-xs text-slate-400 transition hover:text-aurora-lime"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Reset</span>
        </button>
      </div>

      {/* Instant Search Bar */}
      <div>
        <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">
          Vehicle Search
        </label>
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" />
          <input
            type="text"
            placeholder="e.g. Nexon, Seal, Tata..."
            value={filters.search || ''}
            onChange={(e) => onChange('search', e.target.value)}
            className="w-full rounded-xl border border-aurora-border bg-aurora-base py-2 pl-9 pr-3 text-xs text-aurora-text placeholder-slate-500 transition focus:border-aurora-violet focus:outline-none"
          />
        </div>
      </div>

      {/* Max Budget Slider */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <label className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
            Max Budget
          </label>
          <span className="font-mono text-xs font-bold text-aurora-lime">
            {filters.maxPrice
              ? formatBudget(budgetValue)
              : 'Any Budget'}
          </span>
        </div>
        <input
          type="range"
          min={priceMin}
          max={priceMax}
          step="100000"
          value={budgetValue}
          onChange={(e) => onChange('maxPrice', Number(e.target.value))}
          className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-aurora-raised accent-violet-500"
        />
        <div className="flex justify-between text-[11px] text-slate-500 mt-1 font-mono">
          <span>{formatBudget(priceMin)}</span>
          <span>{formatBudget(Math.round((priceMin + priceMax) / 2 / 100000) * 100000)}</span>
          <span>{formatBudget(priceMax)}</span>
        </div>
      </div>

      {/* Minimum Claimed Range */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <label className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
            Min Claimed Range
          </label>
          <span className="font-mono text-xs font-bold text-aurora-blue">
            {filters.minRange ? `${minRangeValue} km+` : 'Any'}
          </span>
        </div>
        <input
          type="range"
          min={rangeMin}
          max={rangeMax}
          step="25"
          value={minRangeValue}
          onChange={(e) => onChange('minRange', Number(e.target.value))}
          className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-aurora-raised accent-blue-500"
        />
        <div className="flex justify-between text-[11px] text-slate-500 mt-1 font-mono">
          <span>{rangeMin} km</span>
          <span>{Math.round((rangeMin + rangeMax) / 2 / 25) * 25} km</span>
          <span>{rangeMax} km</span>
        </div>
      </div>

      {/* Body Types */}
      <div>
        <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2.5">
          Body Type
        </label>
        <div className="flex flex-wrap gap-1.5">
          {bodyTypes.map((type) => {
            const isSelected = currentBodyTypes.includes(type);
            return (
              <button
                key={type}
                type="button"
                onClick={() => handleBodyTypeToggle(type)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                  isSelected
                    ? 'bg-aurora-violet font-bold text-white shadow-violet'
                    : 'border border-aurora-border bg-aurora-base text-slate-300 hover:text-aurora-text'
                }`}
              >
                {type}
              </button>
            );
          })}
        </div>
      </div>

      {/* Manufacturers / Brands */}
      <div>
        <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2.5">
          Manufacturers
        </label>
        <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
          {brands.length === 0 && <p className="px-1.5 py-2 text-xs text-slate-500">No manufacturers have more than 2 EVs yet.</p>}
          {brands.map((b) => {
            const isChecked = currentBrands.includes(b.name);
            return (
              <label
                key={b._id}
                className="flex cursor-pointer items-center justify-between rounded-lg p-1.5 text-xs hover:bg-aurora-raised/60"
              >
                <div className="flex items-center gap-2 text-slate-300">
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => handleBrandToggle(b.name)}
                    className="w-3.5 h-3.5 accent-emerald-500 rounded cursor-pointer"
                  />
                  <span>{b.name}</span>
                </div>
                <span className="text-[11px] text-slate-500 font-mono">
                  {b.activeEvCount || ''}
                </span>
              </label>
            );
          })}
        </div>
      </div>

      {/* Seating Capacity */}
      <div>
        <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">
          Seats
        </label>
        <div className="grid grid-cols-3 gap-2">
          {seatCapacities.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onChange('seats', filters.seats === String(s) ? '' : String(s))}
              className={`py-1.5 rounded-lg text-xs font-medium border text-center transition ${
                filters.seats === String(s)
                  ? 'border-aurora-lime/35 bg-aurora-lime/10 text-aurora-lime'
                  : 'border-aurora-border bg-aurora-base text-slate-300 hover:border-aurora-violet/40'
              }`}
            >
              {s} Seats
            </button>
          ))}
          {seatCapacities.length === 0 && <p className="col-span-3 text-xs text-slate-500">No seating-capacity data available.</p>}
        </div>
      </div>
    </div>
  );
}
