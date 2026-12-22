type ScopeHint = {
  changes: "none" | "reversible" | "irreversible";
  personal_data: boolean;
};

type Protocol = {
  type: string;
  endpoint: string;
  description: string;
  access?: "session" | "signed_in";
};

type Json = string | boolean | number | null | readonly Json[] | { readonly [key: string]: Json };
type Extension = { version: string; endpoint?: string; [field: string]: Json | undefined };

export interface PoppyOptions {
  organization: { name: string; domain: string; logo_uri?: string };
  protocol_version?: "1.0";
  supported_versions?: Record<string, string>;
  /** Exact public authorities; defaults to organization.domain. */
  hosts?: readonly string[] | undefined;
  /** Pass resolve("/") from $app/paths when using paths.base. */
  base?: string | undefined;
  /** By default an exact app route takes precedence over generated OAuth metadata. */
  manageOAuthRoute?: boolean | undefined;
  web?: { disabled?: boolean; unscoped?: boolean; browser_session_endpoint?: string };
  apis?: readonly { type: "mcp" | "openapi"; url: string; description: string }[];
  agent?: { protocols: readonly Protocol[] };
  tasks?: { endpoint: string };
  extensions?: Record<string, readonly Extension[]>;
  oauth?: {
    issuer: string;
    disabled?: boolean;
    scopes_supported?: readonly string[];
    scopes?: Record<string, string>;
    scope_hints?: Record<string, ScopeHint>;
  };
}

type Authority = string & { readonly __authority: unique symbol };

function invalid(field: string, hint = ""): never {
  throw new TypeError("sveltekit-poppy: invalid " + field + (hint ? " — " + hint : ""));
}

function object(value: unknown, path: string, keys?: string) {
  if (!value || typeof value !== "object") invalid(path);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) invalid(path);
  if (keys) {
    const allowed = keys.split(" ");
    for (const key of Object.keys(value)) if (!allowed.includes(key)) invalid(path + "." + key);
  }
}

function list<T>(value: readonly T[], path: string, required = false): readonly T[] {
  if (!Array.isArray(value) || (required && !value.length)) invalid(path);
  return value;
}

function text(value: string, path: string) {
  if (typeof value !== "string" || !value.trim()) invalid(path, "expected nonblank text");
}

function flag(value: boolean | undefined, path: string) {
  if (value !== undefined && typeof value !== "boolean") invalid(path);
}

function host(value: string, field: string): Authority {
  if (typeof value !== "string" || !/^[a-z0-9.-]+(?::[1-9]\d{0,4})?$/i.test(value)) invalid(field);
  // WHATWG hosts permit labels that are not valid DNS names.
  const lower = value.toLowerCase();
  const [name] = lower.split(":");
  const labels = name.split(".");
  if (
    name.length > 253 ||
    name === "0.0.0.0" ||
    labels.length < 2 ||
    labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  )
    invalid(field);
  // URL silently canonicalizes octal/short IPs and strips explicit HTTPS default ports.
  if (URL.parse("https://" + lower)?.host !== lower)
    invalid(field, "use a canonical host without :443");
  return lower as Authority;
}

function https(value: string, path: string, allowQuery = false) {
  // URL accepts bad escapes and strips whitespace; never publish a repaired protocol URL.
  if (
    typeof value !== "string" ||
    /[\s\p{Cc}\\#]|%(?![\da-f]{2})/iu.test(value) ||
    (!allowQuery && value.includes("?"))
  )
    invalid(path);
  const authority = /^https:\/\/([^/?]+)/.exec(value)?.[1];
  if (!authority) invalid(path, "expected an absolute HTTPS URL");
  return host(authority, path);
}

function scope(value: string, path: string) {
  // OAuth scope tokens exclude whitespace, quotes, backslashes and non-ASCII text.
  if (typeof value !== "string" || !/^[\x21\x23-\x5b\x5d-\x7e]+$/.test(value))
    invalid(path, "expected an OAuth scope token");
}

function parseOAuth(oauth: PoppyOptions["oauth"]) {
  if (oauth === undefined) return;
  object(oauth, "oauth", "issuer disabled scopes_supported scopes scope_hints");
  https(oauth.issuer, "oauth.issuer");
  flag(oauth.disabled, "oauth.disabled");
  const { scopes, scope_hints, scopes_supported = [], issuer, disabled } = oauth;
  for (const token of list(scopes_supported, "oauth.scopes_supported"))
    scope(token, "oauth.scopes_supported");
  if (scopes !== undefined) {
    object(scopes, "oauth.scopes");
    for (const [token, description] of Object.entries(scopes)) {
      scope(token, "oauth.scopes");
      text(description, "oauth.scopes");
    }
  }
  if (scope_hints !== undefined) {
    object(scope_hints, "oauth.scope_hints");
    for (const [token, hint] of Object.entries(scope_hints)) {
      scope(token, "oauth.scope_hints");
      object(hint, "oauth.scope_hints", "changes personal_data");
      if (
        !["none", "reversible", "irreversible"].includes(hint.changes) ||
        typeof hint.personal_data !== "boolean"
      )
        invalid("oauth.scope_hints");
    }
  }
  return {
    auth: { issuer, disabled, scopes, scope_hints },
    metadata: {
      authorization_servers: [issuer],
      scopes_supported: scopes_supported.length ? scopes_supported : undefined,
    },
  };
}

const standardExtensions = [
  "browser-control",
  "disclosures",
  "links",
  "mediated-sign-in",
  "operations",
  "ucp",
];
const reservedParameters = [
  "grant_type",
  "scope",
  "client_id",
  "client_secret",
  "client_assertion",
  "client_assertion_type",
  "resource",
  "sign_in_id",
  "one_time_code",
];

function checkMediated(entry: Extension) {
  const path = "mediated-sign-in";
  object(entry, path, "version fields scopes");
  const { fields, scopes } = entry;
  if (!Array.isArray(fields) || !fields.length) invalid(path + ".fields");
  if (!Array.isArray(scopes) || !scopes.length) invalid(path + ".scopes");
  const seen = new Set<string>();
  for (const field of fields) {
    object(field, path + ".fields", "name label secret");
    text(field.name, path + ".fields.name");
    text(field.label, path + ".fields.label");
    // Field names become token parameters; duplicates and OAuth parameter collisions are ambiguous.
    if (
      typeof field.secret !== "boolean" ||
      field.name !== field.name.trim() ||
      reservedParameters.includes(field.name) ||
      seen.has(field.name)
    )
      invalid(path + ".fields");
    seen.add(field.name);
  }
  for (const token of scopes) scope(token, path + ".scopes");
}

function checkExtensions(
  extensions: NonNullable<PoppyOptions["extensions"]>,
  signIn: boolean,
  browserJoin: boolean,
) {
  object(extensions, "extensions");
  for (const [name, entries] of Object.entries(extensions)) {
    // Poppy reserves unqualified names; custom extensions need a domain namespace, not a port.
    if (!standardExtensions.includes(name)) {
      const domain = /^([^/:]+)\/\S+$/.exec(name)?.[1];
      if (!domain) invalid("extension name", "use domain/name");
      host(domain, "extension name");
    }
    if (name === "mediated-sign-in" && !signIn)
      invalid("mediated-sign-in", "requires an enabled issuer");
    const versions = new Set<string>();
    for (const entry of list(entries, name, true)) {
      object(entry, name);
      if (
        typeof entry.version !== "string" ||
        !/^\d+$/.test(entry.version) ||
        versions.has(entry.version)
      )
        invalid(name + ".version");
      versions.add(entry.version);
      if (entry.endpoint !== undefined) https(entry.endpoint, name + ".endpoint");
      if (
        !browserJoin &&
        ((name === "operations" && entry.version === "3" && entry.endpoint) ||
          (name === "browser-control" && entry.version === "1"))
      )
        invalid(name, "requires web.browser_session_endpoint");
      if (name === "mediated-sign-in" && entry.version === "1") checkMediated(entry);
    }
  }
}

function parseBase(value = "") {
  if (typeof value !== "string") invalid("base");
  const base = value.replace(/\/$/, "");
  if (!base) return "";
  // URL resolves dot segments and double slashes instead of rejecting invalid mount points.
  if (!/^(?:\/[^/?#\\\s]+)+$/.test(base) || /%(?![\da-f]{2})|\/(?:\.|%2e){1,2}(?:\/|$)/i.test(base))
    invalid("base");
  return new URL(base, "https://example.invalid").pathname;
}

export function parse(input: PoppyOptions) {
  // Snapshot accessors once and discard hidden toJSON hooks before validating public data.
  let options: PoppyOptions;
  try {
    options = structuredClone(input);
  } catch {
    invalid("options", "expected plain data");
  }
  object(
    options,
    "options",
    "organization protocol_version supported_versions hosts base manageOAuthRoute web apis agent tasks extensions oauth",
  );
  const {
    organization,
    web = {},
    apis = [],
    agent,
    tasks,
    extensions,
    supported_versions,
    manageOAuthRoute,
  } = options;
  if (options.protocol_version !== undefined && options.protocol_version !== "1.0")
    invalid("protocol_version");
  const base = parseBase(options.base);
  flag(manageOAuthRoute, "manageOAuthRoute");
  object(organization, "organization", "name domain logo_uri");
  text(organization.name, "organization.name");
  const primary = host(organization.domain, "organization.domain");
  if (organization.logo_uri !== undefined)
    https(organization.logo_uri, "organization.logo_uri", true);
  const hosts = new Set(
    options.hosts === undefined
      ? [primary]
      : Array.from(list(options.hosts, "hosts", true), (value) => host(value, "hosts")),
  );
  if (supported_versions !== undefined) {
    object(supported_versions, "supported_versions");
    for (const [version, url] of Object.entries(supported_versions)) {
      if (
        version === "1.0" ||
        !/^\d+\.\d+$/.test(version) ||
        hosts.size !== 1 ||
        !hosts.has(https(url, "supported_versions", true))
      )
        invalid("supported_versions");
    }
  }
  const oauth = parseOAuth(options.oauth);
  const signIn = !!oauth && !oauth.auth.disabled;
  if (agent !== undefined) {
    object(agent, "agent", "protocols");
    for (const protocol of list(agent.protocols, "agent.protocols", true)) {
      object(protocol, "agent.protocols", "type endpoint description access");
      text(protocol.type, "agent.protocols.type");
      text(protocol.description, "agent.protocols.description");
      https(protocol.endpoint, "agent.protocols.endpoint");
      if (
        protocol.access !== undefined &&
        (protocol.type !== "poppy" ||
          !(protocol.access === "session" || (protocol.access === "signed_in" && signIn)))
      )
        invalid("agent.protocols.access");
    }
  }
  if (tasks !== undefined) {
    object(tasks, "tasks", "endpoint");
    https(tasks.endpoint, "tasks.endpoint");
  }
  for (const api of list(apis, "apis")) {
    object(api, "apis", "type url description");
    if (api.type !== "mcp" && api.type !== "openapi") invalid("apis.type");
    https(api.url, "apis.url", true);
    text(api.description, "apis.description");
  }
  object(web, "web", "disabled unscoped browser_session_endpoint");
  flag(web.disabled, "web.disabled");
  flag(web.unscoped, "web.unscoped");
  if (web.browser_session_endpoint !== undefined) {
    https(web.browser_session_endpoint, "web.browser_session_endpoint");
    if (web.browser_session_endpoint.endsWith("/"))
      invalid("web.browser_session_endpoint", "omit the trailing slash");
  }
  if (extensions !== undefined) checkExtensions(extensions, signIn, !!web.browser_session_endpoint);
  if (web.disabled && (web.browser_session_endpoint || (!agent && !apis.length)))
    invalid("web.disabled");
  if (web.unscoped && !web.browser_session_endpoint) invalid("web.unscoped");

  const documents = new Map<string, { discovery: string; metadata: string | undefined }>();
  for (const domain of hosts) {
    const pair = {
      discovery: JSON.stringify({
        protocol_version: "1.0",
        organization: { ...organization, domain },
        web,
        apis: options.apis,
        auth: oauth?.auth,
        agent,
        tasks,
        extensions,
        supported_versions,
      }),
      metadata: oauth && JSON.stringify({ resource: "https://" + domain, ...oauth.metadata }),
    };
    documents.set(domain, pair);
  }
  return { documents, base, manageOAuthRoute };
}
