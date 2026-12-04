/**
 * A settings form described as data: a list of sections, each with fields bound to dotted paths of one object
 * (ServerSettings, a plugin's settings, …). Used by the long server-settings pages so each mirrors the web's fields
 * without a hand-written screen per tab.
 */
import React from 'react';
import { View } from 'react-native';
import { SettingSection } from '@/components/SettingRow';
import { formatList, getPath, parseListInput, setPath, type NumberRules } from './form';
import { MultiSelectField, Note, NumberField, SelectField, SwitchField, TextField, type Choice } from './ui';

interface Base<V> {
  /** Dotted path into the value, e.g. "transcoding.hwAccel". */
  path: string;
  label: string;
  hint?: string;
  /** Shown only when this returns true. */
  visible?: (v: V) => boolean;
  disabled?: (v: V) => boolean;
}

export type FieldSpec<V = unknown> =
  | (Base<V> & { type: 'bool'; def?: boolean; invert?: boolean })
  | (Base<V> & { type: 'text'; def?: string; placeholder?: string; secret?: boolean; mono?: boolean; multiline?: boolean; /** Empty text is stored as null. */ nullable?: boolean; trim?: boolean })
  | (Base<V> & { type: 'number'; def?: number | null; placeholder?: string; rules?: NumberRules })
  | (Base<V> & { type: 'select'; def?: string | number | null; options: Choice<string | number | null>[] | ((v: V) => Choice<string | number | null>[]) })
  | (Base<V> & { type: 'list'; placeholder?: string; mono?: boolean })
  | (Base<V> & { type: 'multi'; options: Choice<string>[] | ((v: V) => Choice<string>[]); allLabel?: string })
  | { type: 'note'; text: string; tone?: 'muted' | 'warning' | 'danger'; visible?: (v: V) => boolean; path?: undefined }
  | { type: 'custom'; render: (v: V, set: (next: V) => void) => React.ReactNode; visible?: (v: V) => boolean; path?: undefined };

export interface SectionSpec<V = unknown> {
  title?: string;
  note?: string;
  fields: FieldSpec<V>[];
  visible?: (v: V) => boolean;
}

export function SchemaForm<V>({ sections, value, onChange }: { sections: SectionSpec<V>[]; value: V; onChange: (next: V) => void }) {
  return (
    <View>
      {sections
        .filter((s) => !s.visible || s.visible(value))
        .map((s, i) => {
          const fields = s.fields.filter((f) => !f.visible || f.visible(value));
          const notes = fields.filter((f) => f.type === 'note' || f.type === 'custom');
          const inCard = fields.filter((f) => f.type !== 'note' && f.type !== 'custom');
          return (
            <View key={`${s.title ?? ''}${i}`}>
              {s.note ? <Note style={{ marginBottom: 6 }}>{s.note}</Note> : null}
              {inCard.length ? (
                <SettingSection title={s.title}>
                  {inCard.map((f) => (
                    <Field key={f.path} f={f} value={value} onChange={onChange} />
                  ))}
                </SettingSection>
              ) : s.title ? (
                <SettingSection title={s.title}>
                  <View />
                </SettingSection>
              ) : null}
              {notes.map((f, j) =>
                f.type === 'note' ? (
                  <Note key={`n${j}`} tone={f.tone} style={{ marginTop: -8, marginBottom: 12 }}>
                    {f.text}
                  </Note>
                ) : f.type === 'custom' ? (
                  <View key={`c${j}`} style={{ marginBottom: 12 }}>
                    {f.render(value, onChange)}
                  </View>
                ) : null,
              )}
            </View>
          );
        })}
    </View>
  );
}

function Field<V>({ f, value, onChange }: { f: FieldSpec<V>; value: V; onChange: (next: V) => void }) {
  if (f.type === 'note' || f.type === 'custom') return null;
  const raw = getPath(value, f.path);
  const set = (v: unknown) => onChange(setPath(value, f.path, v));
  const disabled = f.disabled?.(value);
  switch (f.type) {
    case 'bool': {
      const on = (raw as boolean | undefined) ?? f.def ?? false;
      return <SwitchField label={f.label} hint={f.hint} disabled={disabled} value={f.invert ? !on : on} onChange={(v) => set(f.invert ? !v : v)} />;
    }
    case 'text':
      return (
        <TextField
          label={f.label}
          hint={f.hint}
          placeholder={f.placeholder}
          secure={f.secret}
          mono={f.mono}
          multiline={f.multiline}
          editable={!disabled}
          value={(raw as string | null | undefined) ?? f.def ?? ''}
          onChange={(s) => {
            const v = f.trim ? s.trim() : s;
            set(f.nullable && !v.trim() ? null : v);
          }}
        />
      );
    case 'number':
      return <NumberField label={f.label} hint={f.hint} placeholder={f.placeholder} rules={f.rules} value={(raw as number | null | undefined) ?? f.def ?? null} onChange={set} />;
    case 'select': {
      const options = typeof f.options === 'function' ? f.options(value) : f.options;
      const cur = (raw as string | number | null | undefined) ?? f.def ?? null;
      return <SelectField label={f.label} hint={f.hint} disabled={disabled} value={cur} options={options} onChange={set} />;
    }
    case 'list':
      return <ListField label={f.label} hint={f.hint} placeholder={f.placeholder} mono={f.mono} value={(raw as string[] | undefined) ?? []} onChange={set} />;
    case 'multi': {
      const options = typeof f.options === 'function' ? f.options(value) : f.options;
      return <MultiSelectField label={f.label} hint={f.hint} options={options} allLabel={f.allLabel} selected={(raw as string[] | null | undefined) ?? (f.allLabel ? null : [])} onChange={set} />;
    }
  }
}

/** Comma-separated list of strings (languages, repository URLs). */
export function ListField({ label, hint, placeholder, mono, value, onChange }: { label: string; hint?: string; placeholder?: string; mono?: boolean; value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = React.useState(formatList(value));
  React.useEffect(() => {
    setText((cur) => (formatList(parseListInput(cur)) === formatList(value) ? cur : formatList(value)));
  }, [value]);
  return (
    <TextField
      label={label}
      hint={hint}
      placeholder={placeholder}
      mono={mono}
      value={text}
      onChange={(s) => {
        setText(s);
        onChange(parseListInput(s));
      }}
    />
  );
}
