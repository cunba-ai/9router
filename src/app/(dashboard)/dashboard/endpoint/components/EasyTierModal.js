"use client";

import { useState } from "react";
import { Button, Input, Modal } from "@/shared/components";
import { cn } from "@/shared/utils/cn";

// Same field styling as the shared Input, hand-rolled for the two fields the
// shared component cannot host (a textarea and a password box with its own
// reveal toggle).
const FIELD_CLASS = "w-full py-2.5 px-3.5 text-sm text-text-main rounded-[14px] lg-inset placeholder-text-muted/70 focus:outline-none focus:ring-2 focus:ring-brand-500/25 focus:border-brand-500/40 focus:bg-white/55 dark:focus:bg-white/8 transition-all duration-200 ease-out disabled:opacity-50 disabled:cursor-not-allowed text-[16px] sm:text-sm";
// Same invalid-state highlight as the shared Input.
const FIELD_ERROR_CLASS = "ring-1 ring-red-500 focus:ring-2 focus:ring-red-500/40 border-red-500/40";

function FieldError({ message }) {
  if (!message) return null;
  return (
    <p role="alert" className="flex items-center gap-1 text-xs text-red-500">
      <span aria-hidden="true" className="material-symbols-outlined text-[14px]">error</span>
      {message}
    </p>
  );
}

/** Enable/Edit form for the EasyTier row. Validation messages come from the server. */
export default function EasyTierModal({
  isOpen,
  title,
  submitLabel,
  initial,
  submitting = false,
  fieldErrors = {},
  onClose,
  onSubmit,
}) {
  // The row only mounts this component while the modal is open, so plain
  // lazy initializers refill the form from `initial` on every open.
  const [peers, setPeers] = useState(initial?.peers || "");
  const [networkName, setNetworkName] = useState(initial?.networkName || "");
  const [secret, setSecret] = useState("");
  const [hostname, setHostname] = useState(initial?.hostname || "");
  const [ipv4, setIpv4] = useState(initial?.ipv4 || "");
  const [showSecret, setShowSecret] = useState(false);

  const hasSecret = Boolean(initial?.hasSecret);

  const handleSubmit = () => {
    if (submitting) return;
    onSubmit({
      peers,
      networkName: networkName.trim(),
      networkSecret: secret,
      hostname: hostname.trim(),
      ipv4: ipv4.trim(),
    });
  };

  return (
    <Modal
      isOpen={isOpen}
      title={title}
      onClose={() => { if (!submitting) onClose(); }}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="easytier-peers" className="text-sm font-medium text-text-main">
            Relay Server(s)
            <span className="text-red-500 ml-1">*</span>
          </label>
          <textarea
            id="easytier-peers"
            rows={3}
            value={peers}
            onChange={(e) => setPeers(e.target.value)}
            placeholder="tcp://public.easytier.top:11010"
            disabled={submitting}
            aria-invalid={fieldErrors.peers ? true : undefined}
            className={cn(FIELD_CLASS, "resize-y", fieldErrors.peers && FIELD_ERROR_CLASS)}
          />
          {fieldErrors.peers ? (
            <FieldError message={fieldErrors.peers} />
          ) : (
            <p className="text-xs text-text-muted">One per line or separated by commas.</p>
          )}
        </div>

        <Input
          label="Network Name"
          required
          value={networkName}
          onChange={(e) => setNetworkName(e.target.value)}
          error={fieldErrors.networkName}
          disabled={submitting}
        />

        <div className="flex flex-col gap-1.5">
          <label htmlFor="easytier-secret" className="text-sm font-medium text-text-main">
            Network Password
            {!hasSecret && <span className="text-red-500 ml-1">*</span>}
          </label>
          <div className="relative">
            <input
              id="easytier-secret"
              type={showSecret ? "text" : "password"}
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder={hasSecret ? "Saved. Leave blank to keep." : ""}
              disabled={submitting}
              autoComplete="new-password"
              aria-invalid={fieldErrors.networkSecret ? true : undefined}
              className={cn(FIELD_CLASS, "pr-10", fieldErrors.networkSecret && FIELD_ERROR_CLASS)}
            />
            <button
              type="button"
              tabIndex={-1}
              aria-label={showSecret ? "Hide password" : "Show password"}
              title={showSecret ? "Hide password" : "Show password"}
              onClick={() => setShowSecret((v) => !v)}
              className="absolute inset-y-0 right-0 flex items-center pr-3 text-text-muted transition-colors hover:text-text-main"
            >
              <span className="material-symbols-outlined text-[18px]">{showSecret ? "visibility_off" : "visibility"}</span>
            </button>
          </div>
          <FieldError message={fieldErrors.networkSecret} />
        </div>

        <Input
          label="Node Name"
          value={hostname}
          onChange={(e) => setHostname(e.target.value)}
          hint="Shown to other members. Defaults to this machine's name."
          error={fieldErrors.hostname}
          disabled={submitting}
        />

        <Input
          label="Virtual IP"
          value={ipv4}
          onChange={(e) => setIpv4(e.target.value)}
          placeholder="Automatic (DHCP)"
          hint="Leave blank for automatic assignment, or set a static address such as 10.147.33.10."
          error={fieldErrors.ipv4}
          disabled={submitting}
        />

        <div className="flex gap-2">
          <Button onClick={handleSubmit} fullWidth loading={submitting}>
            {submitLabel}
          </Button>
          <Button onClick={onClose} variant="ghost" fullWidth disabled={submitting}>
            Cancel
          </Button>
        </div>
      </div>
    </Modal>
  );
}
