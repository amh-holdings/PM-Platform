"use client";

import { useState } from "react";
import { ENGAGEMENT_TYPES, OPERATING_COMPANIES, SERVICE_LABELS, type EngagementType, type ServiceEngagement } from "@/lib/service-engagements";

const control = "mt-1 block w-full rounded-md border bg-background p-2 text-sm";

export function EngagementSettingsFields({ settings }: { settings?: ServiceEngagement }) {
  const [type, setType] = useState<EngagementType>(settings?.engagement_type ?? "epc");
  const definition = ENGAGEMENT_TYPES[type];
  const selected = settings?.service_codes ?? definition.suggested;
  return (
    <div className="space-y-4">
      {!settings && <div className="grid gap-3 sm:grid-cols-2">
        <label>Engagement type
          <select name="engagement_type" className={control} value={type} onChange={event => setType(event.target.value as EngagementType)}>
            {Object.entries(ENGAGEMENT_TYPES).map(([value, entry]) => <option key={value} value={value}>{entry.label}</option>)}
          </select>
        </label>
        <label>Operating company
          <select name="operating_company" className={control} defaultValue="" required>
            <option value="">Choose company</option>
            {Object.entries(OPERATING_COMPANIES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>}
      <fieldset key={type} className="grid gap-2 rounded-md border p-3 sm:grid-cols-2">
        <legend className="px-1 font-medium">Services in scope</legend>
        <label className="flex gap-2"><input type="checkbox" checked disabled />{type === "rapid_precon" ? "Scope and delivery authority" : SERVICE_LABELS.commercial}</label>
        {definition.services.filter(service => service !== "commercial").map(service =>
          <label key={service} className="flex gap-2">
            <input name="service" type="checkbox" value={service} defaultChecked={selected.includes(service)} />
            {SERVICE_LABELS[service]}
          </label>,
        )}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Delivery lead
          <input name="delivery_lead" className={control} maxLength={150} defaultValue={settings?.delivery_lead ?? ""} />
        </label>
        <label>Scope or contract source URL
          <input name="scope_source" type="url" className={control} maxLength={1000} defaultValue={settings?.scope_source ?? ""} />
        </label>
      </div>
    </div>
  );
}
