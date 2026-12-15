"use client";

// Shared Note textarea for the Create and Edit API key modals (label,
// counter and maxLength stay identical between the two).
import PropTypes from "prop-types";
import { API_KEY_NOTE_MAX_LENGTH } from "@/shared/constants/apiKeys.js";

export default function KeyNoteField({ id, value, onChange }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-text-main">Note</label>
      <textarea
        id={id}
        rows={3}
        value={value}
        onChange={onChange}
        placeholder="What is this key used for?"
        maxLength={API_KEY_NOTE_MAX_LENGTH}
        className="w-full resize-y rounded-[14px] lg-inset px-3.5 py-2.5 text-sm text-text-main placeholder-text-muted/70 focus:outline-none focus:ring-2 focus:ring-brand-500/25 focus:border-brand-500/40 transition-all duration-200 ease-out"
      />
      <p className="text-xs text-text-muted">{value.length}/{API_KEY_NOTE_MAX_LENGTH}</p>
    </div>
  );
}

KeyNoteField.propTypes = {
  id: PropTypes.string.isRequired,
  value: PropTypes.string.isRequired,
  onChange: PropTypes.func.isRequired,
};
