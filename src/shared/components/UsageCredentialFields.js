import PropTypes from "prop-types";
import { Input } from "@/shared/components";

// Renders the field list of a registry `usageCredential` declaration (the
// per-connection quota credential, e.g. a cloud AK/SK pair). Shared by the
// add-connection dialog (AddApiKeyModal) and the quota-card credential editor
// (UsageCredentialModal); values live in the parent, write-only.
export default function UsageCredentialFields({ fields, values, onChange, disabled }) {
  return (
    <>
      {(fields || []).map((field) => (
        <Input
          key={field.key}
          label={field.label}
          type={field.secret ? "password" : "text"}
          value={values[field.key] || ""}
          onChange={(event) => onChange(field.key, event.target.value)}
          placeholder={field.placeholder}
          hint={field.hint}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          required={field.required}
        />
      ))}
    </>
  );
}

UsageCredentialFields.propTypes = {
  fields: PropTypes.arrayOf(
    PropTypes.shape({
      key: PropTypes.string.isRequired,
      label: PropTypes.string.isRequired,
      placeholder: PropTypes.string,
      hint: PropTypes.string,
      secret: PropTypes.bool,
      required: PropTypes.bool,
    })
  ).isRequired,
  values: PropTypes.object.isRequired,
  onChange: PropTypes.func.isRequired,
  disabled: PropTypes.bool,
};
