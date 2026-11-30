/* Pure definitions shared by the app, the seed and the docs: the trust ladder and the connector catalogue. */

/*
 * Trust ladder. A client starts as a pilot and is interlinked more deeply as trust is earned on both sides.
 * Each level says what is shared, what is connected, and what evidence moves a client to the next level.
 */
export const TRUST = [
  { level: 1, name: "Pilot", en: "One job, documents by portal. Quotes, requests, delivery status; nothing connected to the client's systems.",
    unlocks: ["Requests and quotes", "Project progress (read-only)", "Documents shared by RGS"], next: ["First project delivered", "Portal used by the client's PM", "No payment more than 30 days late"] },
  { level: 2, name: "Project partner", en: "Live projects: inspections, sign-offs, findings and claims worked together in the portal.",
    unlocks: ["Inspections and tag status", "Sign-offs and findings", "Payment claims and statements", "Personal agents for client staff", "Scheduled reports"], next: ["Data-sharing agreement signed", "SSO configured", "Two or more projects", "Findings closed on time"] },
  { level: 3, name: "Integrated", en: "Systems connected: single sign-on, field ledger, procurement and ERP sync, warehouse feed.",
    unlocks: ["Single sign-on (SAML / OIDC)", "Field ledger and verification", "Procurement sync (Ariba / iSupplier)", "ERP invoice and PO sync", "Power BI warehouse feed"], next: ["12 months as a client", "Framework or call-off contract", "Executive sponsor on both sides"] },
  { level: 4, name: "Strategic", en: "Embedded: shared planning, client staff on RGS edge nodes, agent-to-agent automation within agreed limits, co-branded portal.",
    unlocks: ["Agent-to-agent approvals within limits", "Shared turnaround planning", "Co-branded (white-label) portal", "Client devices on RGS edge nodes"], next: [] },
] as const;

export const FEATURE_LEVEL = { scheduled_reports: 2, field_ledger: 3, warehouse: 3, sso: 3, erp_sync: 3, white_label: 4, agent_to_agent: 4 } as const;
export type Feature = keyof typeof FEATURE_LEVEL;
export const trustAllows = (level: number, f: Feature) => level >= FEATURE_LEVEL[f];

// ── Connector catalogue: real field mappings and validation rules; transport simulated until credentials are issued ──

type Mapping = { onesite: string; external: string; transform?: string };
export const CONNECTORS: Record<string, { name: string; category: "erp" | "procurement" | "crm" | "identity" | "analytics"; entity: string; direction: "push" | "pull" | "both"; protocol: string; mapping: Mapping[] }> = {
  oracle_fusion: { name: "Oracle Fusion Cloud ERP", category: "erp", entity: "AR invoices", direction: "both", protocol: "REST /fscmRestApi receivablesInvoices",
    mapping: [{ onesite: "invoices.ref", external: "TransactionNumber" }, { onesite: "client.oracle_customer_id", external: "BillToCustomerNumber" }, { onesite: "invoices.issued_at", external: "TransactionDate", transform: "date" },
      { onesite: "invoices.subtotal", external: "receivablesInvoiceLines.LineAmount" }, { onesite: "invoices.vat", external: "TaxAmount", transform: "15% KSA VAT" }, { onesite: "invoices.po_number", external: "PurchaseOrder" }, { onesite: "invoices.zatca_uuid", external: "DFF.ZATCA_UUID" }] },
  oracle_ebs: { name: "Oracle E-Business Suite R12", category: "erp", entity: "AR invoices", direction: "push", protocol: "Integrated SOA Gateway · AR_INVOICE_API_PUB",
    mapping: [{ onesite: "invoices.ref", external: "TRX_NUMBER" }, { onesite: "client.oracle_customer_id", external: "BILL_TO_CUSTOMER_ID" }, { onesite: "invoices.total", external: "AMOUNT" }, { onesite: "invoices.po_number", external: "PURCHASE_ORDER" }] },
  sap_s4: { name: "SAP S/4HANA", category: "erp", entity: "Billing documents", direction: "both", protocol: "OData API_BILLING_DOCUMENT_SRV / API_SALES_ORDER_SRV",
    mapping: [{ onesite: "invoices.ref", external: "BillingDocument" }, { onesite: "client.vendor_code", external: "SoldToParty" }, { onesite: "invoices.total", external: "TotalNetAmount" }, { onesite: "invoices.po_number", external: "PurchaseOrderByCustomer" }, { onesite: "projects.ref", external: "WBSElement" }] },
  sap_ecc: { name: "SAP ECC 6.0", category: "erp", entity: "Billing documents", direction: "push", protocol: "IDoc INVOIC02 via PI/PO",
    mapping: [{ onesite: "invoices.ref", external: "E1EDK01-BELNR" }, { onesite: "invoices.po_number", external: "E1EDK02-BELNR (qualifier 001)" }, { onesite: "invoices.total", external: "E1EDS01-SUMME" }] },
  ariba: { name: "SAP Ariba Network (Aramco)", category: "procurement", entity: "PO flip invoices", direction: "both", protocol: "cXML 1.2 InvoiceDetailRequest / OrderRequest",
    mapping: [{ onesite: "invoices.po_number", external: "OrderReference@orderID" }, { onesite: "client.vendor_code", external: "Sender/Credential (NetworkID)" }, { onesite: "invoices.ref", external: "InvoiceDetailRequestHeader@invoiceID" },
      { onesite: "invoices.subtotal", external: "InvoiceDetailSummary/SubtotalAmount" }, { onesite: "invoices.vat", external: "InvoiceDetailSummary/Tax" }, { onesite: "inspections (green handover)", external: "Attachment: service entry evidence" }] },
  isupplier: { name: "Oracle iSupplier Portal", category: "procurement", entity: "Invoices against PO", direction: "push", protocol: "iSupplier invoice upload (XML)",
    mapping: [{ onesite: "invoices.po_number", external: "PO_NUMBER" }, { onesite: "invoices.ref", external: "INVOICE_NUM" }, { onesite: "invoices.total", external: "INVOICE_AMOUNT" }] },
  salesforce: { name: "Salesforce Sales Cloud", category: "crm", entity: "Opportunities", direction: "both", protocol: "REST sObjects/Opportunity, upsert on External_Id__c",
    mapping: [{ onesite: "crm.ref", external: "External_Id__c" }, { onesite: "crm.account_name", external: "Account.Name" }, { onesite: "crm.stage", external: "StageName", transform: "stage map" }, { onesite: "crm.value", external: "Amount" }, { onesite: "crm.close_date", external: "CloseDate" }] },
  dynamics: { name: "Microsoft Dynamics 365 Sales", category: "crm", entity: "Opportunities", direction: "both", protocol: "Dataverse Web API /opportunities",
    mapping: [{ onesite: "crm.ref", external: "rgs_externalid" }, { onesite: "crm.title", external: "name" }, { onesite: "crm.value", external: "estimatedvalue" }, { onesite: "crm.probability", external: "closeprobability" }] },
  hubspot: { name: "HubSpot", category: "crm", entity: "Deals", direction: "both", protocol: "CRM v3 /objects/deals, batch upsert",
    mapping: [{ onesite: "crm.ref", external: "rgs_ref (custom)" }, { onesite: "crm.title", external: "dealname" }, { onesite: "crm.stage", external: "dealstage" }, { onesite: "crm.value", external: "amount" }] },
  entra_id: { name: "Microsoft Entra ID (Azure AD)", category: "identity", entity: "Users (SCIM 2.0)", direction: "pull", protocol: "SAML 2.0 / OIDC + SCIM provisioning",
    mapping: [{ onesite: "profiles.email", external: "userName" }, { onesite: "profiles.full_name", external: "displayName" }, { onesite: "profiles.role", external: "appRoleAssignments", transform: "group → role" }] },
  okta: { name: "Okta", category: "identity", entity: "Users (SCIM 2.0)", direction: "pull", protocol: "OIDC + SCIM provisioning",
    mapping: [{ onesite: "profiles.email", external: "userName" }, { onesite: "profiles.role", external: "groups", transform: "group → role" }] },
  power_bi: { name: "Power BI / Microsoft Fabric", category: "analytics", entity: "Warehouse tables", direction: "push", protocol: "Web connector on /api/warehouse (star schema), scheduled refresh",
    mapping: [{ onesite: "metrics_daily", external: "fact_metrics_daily" }, { onesite: "sites", external: "dim_site" }, { onesite: "projects", external: "dim_project" }, { onesite: "invoices", external: "fact_invoices" }, { onesite: "inspections", external: "fact_inspections" }] },
};

