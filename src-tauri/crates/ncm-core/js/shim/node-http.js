// The embedded Node HTTP surface needed by upstream's anti-cheat registration.
// Requests are executed by the Rust host and responses are delivered as the
// ClientRequest / IncomingMessage events used by `util/anticheat/http.js`.

class EventEmitter {
  constructor() {
    this.listeners = new Map();
  }

  on(name, listener) {
    if (typeof listener !== "function") throw new TypeError("listener must be a function");
    const listeners = this.listeners.get(name) || [];
    listeners.push(listener);
    this.listeners.set(name, listeners);
    return this;
  }

  once(name, listener) {
    const wrapped = (...args) => {
      this.removeListener(name, wrapped);
      listener.apply(this, args);
    };
    return this.on(name, wrapped);
  }

  removeListener(name, listener) {
    const listeners = this.listeners.get(name);
    if (!listeners) return this;
    const index = listeners.indexOf(listener);
    if (index >= 0) listeners.splice(index, 1);
    if (!listeners.length) this.listeners.delete(name);
    return this;
  }

  emit(name, ...args) {
    const listeners = this.listeners.get(name);
    if (!listeners || !listeners.length) {
      if (name === "error") throw args[0] instanceof Error ? args[0] : new Error(String(args[0]));
      return false;
    }
    for (const listener of listeners.slice()) listener.apply(this, args);
    return true;
  }
}

class Agent {
  constructor(options = {}) {
    this.options = options;
    this.keepAlive = Boolean(options.keepAlive);
  }
  destroy() {}
}

class IncomingMessage extends EventEmitter {
  constructor(raw) {
    super();
    this.statusCode = Number(raw.status) || 0;
    this.statusMessage = raw.statusText || "";
    this.headers = raw.headers || {};
    this.complete = true;
    this.httpVersion = "1.1";
    this.httpVersionMajor = 1;
    this.httpVersionMinor = 1;
  }
}

const hostHeader = (target) => {
  const defaultPort = target.protocol === "https:" ? "443" : "80";
  return target.port === defaultPort
    ? target.host.slice(0, -(defaultPort.length + 1))
    : target.host;
};

const normalizeOptions = (input) => {
  if (typeof input === "string" || input instanceof URL) {
    const target = new URL(input.toString());
    return {
      target,
      method: "GET",
      headers: { Host: hostHeader(target) },
      timeoutMs: 0,
      close: false,
    };
  }

  if (!input || typeof input !== "object") {
    throw new TypeError("https.request requires a URL or options object");
  }

  const protocol = input.protocol || "https:";
  const hostname = input.hostname || input.host;
  if (!hostname) throw new TypeError("https.request requires a hostname");
  const authority =
    input.hostname && input.hostname.includes(":") && !input.hostname.startsWith("[")
      ? `[${input.hostname}]`
      : hostname;
  const port = input.port && input.hostname ? `:${input.port}` : "";
  const path = input.path || `${input.pathname || "/"}${input.search || ""}`;
  const target = new URL(
    `${protocol}//${authority}${port}${path.startsWith("/") ? path : `/${path}`}`,
  );
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    throw new TypeError(`unsupported protocol: ${target.protocol}`);
  }

  const headers = {};
  for (const [name, value] of Object.entries(input.headers || {})) {
    if (value === undefined || value === null) continue;
    headers[name] = Array.isArray(value) ? value.map(String) : String(value);
  }
  const close = input.agent === false;
  const hasHost = Object.keys(headers).some((name) => name.toLowerCase() === "host");
  const hasConnection = Object.keys(headers).some((name) => name.toLowerCase() === "connection");
  if (!hasHost) headers.Host = hostHeader(target);
  if (close && !hasConnection) headers.Connection = "close";

  const timeout = Number(input.timeout);
  return {
    target,
    method: String(input.method || "GET").toUpperCase(),
    headers,
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? Math.ceil(timeout) : 0,
    close,
  };
};

class ClientRequest extends EventEmitter {
  constructor(options, callback) {
    super();
    this.options = options;
    this.chunks = [];
    this.ended = false;
    this.destroyed = false;
    if (typeof callback === "function") this.on("response", callback);
  }

  write(chunk, encoding) {
    if (this.ended) throw new Error("write after end");
    if (typeof chunk === "string") this.chunks.push(Buffer.from(chunk, encoding || "utf8"));
    else if (chunk !== undefined && chunk !== null) this.chunks.push(Buffer.from(chunk));
    return true;
  }

  end(chunk, encoding, callback) {
    if (this.ended) throw new Error("end after end");
    if (typeof chunk === "function") callback = chunk;
    else if (chunk !== undefined && chunk !== null) {
      this.write(chunk, typeof encoding === "string" ? encoding : undefined);
    }
    if (typeof callback === "function") this.once("finish", callback);
    this.ended = true;
    this.emit("finish");

    const body = this.chunks.length ? Buffer.concat(this.chunks) : null;
    const options = this.options;
    Promise.resolve()
      .then(() => {
        if (this.destroyed) return null;
        return globalThis.__ncm_host.httpRequest({
          method: options.method,
          url: options.target.toString(),
          headers: options.headers,
          body,
          timeoutMs: options.timeoutMs,
          http1Only: true,
        });
      })
      .then((raw) => {
        if (!raw || this.destroyed) return;
        const response = new IncomingMessage(raw);
        try {
          this.emit("response", response);
          const data = Buffer.from(raw.body || []);
          if (data.length) response.emit("data", data);
          response.emit("end");
          this.emit("close");
        } catch (error) {
          throw new Error(
            `https.request response stream: ${error && error.message ? error.message : error}`,
          );
        }
      })
      .catch((error) => {
        if (this.destroyed) return;
        const failure = error instanceof Error ? error : new Error(String(error));
        if (/timeout/i.test(failure.message)) {
          this.emit("timeout");
          if (this.destroyed) return;
        }
        this.emit("error", failure);
        this.emit("close");
      });

    return this;
  }

  destroy(error) {
    if (this.destroyed) return this;
    this.destroyed = true;
    if (error) this.emit("error", error);
    this.emit("close");
    return this;
  }
}

export { Agent };
export const globalAgent = new Agent({ keepAlive: true });
export const request = (options, callback) =>
  new ClientRequest(normalizeOptions(options), callback);
export const get = (options, callback) =>
  request(
    typeof options === "object" && !(options instanceof URL)
      ? { ...options, method: "GET" }
      : options,
    callback,
  ).end();
export const createServer = () => {
  throw new Error("http.createServer is not available in the embedded NCM protocol runtime");
};

export default { Agent, globalAgent, request, get, createServer };
