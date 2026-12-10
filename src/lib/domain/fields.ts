import type { ReportType } from "@/lib/shared/constants";

export interface FieldDef {
  key: string;
  label: string;
  required?: boolean;
  /** Header variants seen in vendor exports (matched after normalisation). */
  synonyms: string[];
  /** How strongly the presence of this column suggests this report type. */
  signal?: number;
  help?: string;
}

const PHONE = [
  "phone", "mobile", "mobile number", "mobile no", "mobile num", "phone number", "phone no", "contact number",
  "contact no", "contact", "whatsapp number", "whatsapp no", "whatsapp", "wa number", "wa id", "waid", "msisdn",
  "number", "recipient", "recipient number", "to", "to number", "destination", "customer phone", "customer mobile",
  "client mobile", "client phone", "cell", "cell number", "mobile number with country code", "registered mobile",
  "user mobile", "phone num",
];
const NAME = [
  "name", "customer name", "client name", "user name", "username", "full name", "contact name", "recipient name",
  "customer", "client", "user", "lead name", "first name", "applicant name", "profile name",
];
const CAMPAIGN = [
  "campaign", "campaign name", "campaign id", "campaign code", "campaign identifier", "broadcast", "broadcast name",
  "broadcast id", "campaign title", "campaign label",
];
const INFLUENCER = ["influencer", "influencer name", "creator", "creator name", "finfluencer", "partner name", "channel", "affiliate"];
const BROKER = ["broker", "broker name", "platform", "platform name", "broking platform", "brokerage", "exchange partner"];
const REF_LINK = ["referral link", "tracking link", "link", "url", "referral url", "ref link", "cta link", "short link", "button url"];
const REF_CODE = [
  "referral code", "ref code", "referral id", "refcode", "promo code", "invite code", "partner code", "sub broker code",
  "ap code", "referral", "referred by", "referrer code", "utm campaign",
];
const MSG_ID = [
  "message id", "msg id", "messageid", "wamid", "whatsapp message id", "message sid", "sid", "msg sid", "message uuid",
  "gs message id", "external id", "request id",
];
const SENT_AT = [
  "sent at", "sent date", "sent time", "sent on", "date", "timestamp", "message date", "created at", "send time",
  "scheduled at", "time", "date time", "datetime", "submitted at", "sent timestamp", "send date",
];
const STATUS = ["status", "message status", "delivery status", "state", "final status", "current status", "dlr status"];
const DELIVERED_AT = ["delivered at", "delivered time", "delivered on", "delivery time", "delivered timestamp", "delivery date", "delivered date"];
const READ_AT = ["read at", "read time", "read on", "seen at", "read timestamp", "read date"];
const FAILED_AT = ["failed at", "failed time", "failure time", "failed on", "failed timestamp", "failure date"];
const FAILURE = [
  "failure reason", "fail reason", "error", "error message", "reason", "error code", "failure", "error description",
  "failed reason", "error details", "remarks",
];
const TEMPLATE = ["template", "template name", "message template", "template id", "message", "message content", "content", "text", "body", "message text"];
const CLICKED = ["clicked", "link clicked", "click", "clicks", "button clicked", "cta clicked", "url clicked", "link click", "button click"];
const REPLIED = ["replied", "reply", "response", "customer reply", "reply text", "user reply", "last reply", "user response"];
const OPT_OUT = ["opt out", "opted out", "unsubscribed", "optout", "dnd", "do not contact", "stop", "opt-out status", "blocked"];

export const FIELDS: Record<ReportType, FieldDef[]> = {
  message: [
    { key: "phone", label: "Mobile number", required: true, synonyms: PHONE },
    { key: "name", label: "Customer name", synonyms: NAME },
    { key: "sentAt", label: "Sent date / time", synonyms: SENT_AT, signal: 1 },
    { key: "template", label: "Message template / content", synonyms: TEMPLATE, signal: 2 },
    { key: "campaign", label: "Campaign name / ID", synonyms: CAMPAIGN, signal: 2 },
    { key: "influencer", label: "Influencer", synonyms: INFLUENCER, signal: 1 },
    { key: "broker", label: "Broker / platform", synonyms: BROKER },
    { key: "referralLink", label: "Referral / tracking link", synonyms: REF_LINK, signal: 2 },
    { key: "referralCode", label: "Referral code", synonyms: REF_CODE },
    { key: "status", label: "Message status", synonyms: STATUS },
    { key: "messageId", label: "Message ID", synonyms: MSG_ID },
    { key: "deliveredAt", label: "Delivered at", synonyms: DELIVERED_AT },
    { key: "readAt", label: "Read at", synonyms: READ_AT },
    { key: "failureReason", label: "Failure reason", synonyms: FAILURE },
    { key: "clicked", label: "Link clicked", synonyms: CLICKED, help: "Yes/No, count or timestamp" },
    { key: "replied", label: "Reply", synonyms: REPLIED, help: "Yes/No or reply text (STOP replies become opt-outs)" },
    { key: "optOut", label: "Opt-out flag", synonyms: OPT_OUT },
  ],
  delivery: [
    { key: "phone", label: "Mobile number", required: true, synonyms: PHONE },
    { key: "messageId", label: "Message ID", synonyms: MSG_ID, signal: 1 },
    { key: "status", label: "Delivery status", required: true, synonyms: STATUS, signal: 1 },
    { key: "sentAt", label: "Sent timestamp", synonyms: SENT_AT },
    { key: "deliveredAt", label: "Delivered timestamp", synonyms: DELIVERED_AT, signal: 3 },
    { key: "readAt", label: "Read timestamp", synonyms: READ_AT, signal: 2 },
    { key: "failedAt", label: "Failed timestamp", synonyms: FAILED_AT, signal: 3 },
    { key: "failureReason", label: "Failure reason", synonyms: FAILURE, signal: 3 },
    { key: "campaign", label: "Campaign name / ID", synonyms: CAMPAIGN },
    { key: "name", label: "Customer name", synonyms: NAME },
    { key: "clicked", label: "Link clicked", synonyms: CLICKED },
    { key: "replied", label: "Reply", synonyms: REPLIED },
    { key: "optOut", label: "Opt-out flag", synonyms: OPT_OUT },
  ],
  registration: [
    { key: "phone", label: "Mobile number", synonyms: PHONE, help: "Rows without a usable number go to manual review" },
    { key: "name", label: "Customer name", synonyms: NAME },
    {
      key: "registrationDate",
      label: "Registration date",
      synonyms: [
        "registration date", "signup date", "sign up date", "account created", "account created date", "created date",
        "date of registration", "reg date", "account opening date", "opened on", "registered on", "registration time",
        "account open date", "activation date", "onboarding date", "date of joining", "signup time", "date",
      ],
      signal: 3,
    },
    {
      key: "accountStatus",
      label: "Account-opening status",
      synonyms: [
        "account status", "status", "account opening status", "kyc status", "application status", "stage",
        "onboarding status", "activation status", "client status",
      ],
      signal: 2,
    },
    {
      key: "externalId",
      label: "Client / registration ID",
      synonyms: [
        "client id", "client code", "ucc", "ucc code", "account id", "user id", "customer id", "registration id",
        "application id", "lead id", "account number", "client account", "demat id", "trading id",
      ],
      signal: 3,
    },
    { key: "referralCode", label: "Referral code", synonyms: REF_CODE, signal: 2 },
    {
      key: "campaign",
      label: "Campaign identifier",
      synonyms: [...CAMPAIGN, "utm source", "source", "sub source", "lead source", "utm medium"],
    },
    { key: "broker", label: "Broker / platform", synonyms: BROKER, signal: 1 },
  ],
};

export function fieldDef(type: ReportType, key: string): FieldDef | undefined {
  return FIELDS[type].find((f) => f.key === key);
}

export type Mapping = Record<string, string | null>;
