"use client";

// Per-API-key access control, rendered INSIDE the access drawer on the
// api-keys page. Top: "Restrict access" toggle. When restricted: the allowed
// model list (removable rows) and an "Add model" button opening the shared
// ModelSelectModal. The row itself only shows a summary chip — all editing
// lives here.
import { useState } from "react";
import PropTypes from "prop-types";
import { Button, Toggle, ModelSelectModal } from "@/shared/components";
import { translate } from "@/i18n/runtime";

export default function KeyAccessControls({ apiKey, onChange, onRequestRestrict }) {
  const access = apiKey.access || { restricted: false, allow: [] };
  const [pickerOpen, setPickerOpen] = useState(false);
  const [activeProviders, setActiveProviders] = useState([]);
  const [modelAliases, setModelAliases] = useState({});

  const openPicker = async () => {
    setPickerOpen(true);
    // Same sources the combo editor feeds the picker with.
    try {
      const [providersRes, aliasRes] = await Promise.all([fetch("/api/providers"), fetch("/api/models/alias")]);
      if (providersRes.ok) setActiveProviders((await providersRes.json()).connections || []);
      if (aliasRes.ok) setModelAliases((await aliasRes.json()).aliases || {});
    } catch (error) {
      console.log("Error loading picker data:", error);
    }
  };

  const setAllow = (allow) => onChange({ restricted: true, allow });
  const add = (model) => {
    const value = model?.value;
    if (value && !access.allow.some((e) => e.toLowerCase() === value.toLowerCase())) setAllow([...access.allow, value]);
  };
  const remove = (value) => setAllow(access.allow.filter((e) => e !== value));

  return (
    <div className="flex flex-col gap-4" data-testid="key-access">
      <div className="flex items-center justify-between gap-3">
        <Toggle
          size="sm"
          checked={access.restricted}
          label={translate("Restrict access")}
          onChange={(checked) => (checked ? onRequestRestrict() : onChange({ restricted: false, allow: access.allow }))}
        />
      </div>
      {!access.restricted && (
        <p className="text-xs text-text-muted">When restricted, this key can only call the models listed below.</p>
      )}
      {access.restricted && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-text-main">Allowed models</span>
            <span className="text-xs tabular-nums text-text-muted">
              {access.allow.length} {translate("models")}
            </span>
          </div>
          {access.allow.length === 0 ? (
            <p className="text-xs text-text-muted">
              0 {translate("models")}
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {access.allow.map((entry) => (
                <li key={entry} className="flex items-center justify-between gap-2 rounded-lg border border-border px-2.5 py-1.5">
                  <code className="min-w-0 break-all font-mono text-xs text-text-main">{entry}</code>
                  <button
                    type="button"
                    onClick={() => remove(entry)}
                    className="flex size-7 shrink-0 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-red-500/10 hover:text-red-500"
                    title={`Remove ${entry}`}
                    aria-label={`Remove ${entry}`}
                  >
                    <span className="material-symbols-outlined text-[16px]">delete</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Button icon="add" size="sm" variant="secondary" className="self-start" onClick={openPicker}>
            Add model
          </Button>
        </div>
      )}
      {pickerOpen && (
        <ModelSelectModal
          isOpen={pickerOpen}
          onClose={() => setPickerOpen(false)}
          onSelect={add}
          onDeselect={(model) => remove(access.allow.find((e) => e.toLowerCase() === String(model?.value).toLowerCase()))}
          activeProviders={activeProviders}
          modelAliases={modelAliases}
          title={`Allowed for "${apiKey.name}"`}
          addedModelValues={access.allow}
          closeOnSelect={false}
        />
      )}
    </div>
  );
}

KeyAccessControls.propTypes = {
  apiKey: PropTypes.shape({
    id: PropTypes.string.isRequired,
    name: PropTypes.string,
    access: PropTypes.shape({ restricted: PropTypes.bool, allow: PropTypes.arrayOf(PropTypes.string) }),
  }).isRequired,
  onChange: PropTypes.func.isRequired,
  onRequestRestrict: PropTypes.func.isRequired,
};
