"use strict";

var http = require("http");
var https = require("https");
var net = require("net");
var tls = require("tls");
var urlmod = require("url");

var config = null;

function parse(raw) {
  var s = String(raw == null ? "" : raw).replace(/^\s+|\s+$/g, "");
  if (!s) return null;
  if (!/^(https?|socks4a?|socks5h?):\/\//i.test(s)) {
    s = "http://" + s;
  }
  var u = urlmod.parse(s);
  if (!u.hostname) return null;
  var proto = String(u.protocol || "http:").replace(/:$/, "").toLowerCase();
  var defaultPort = proto.indexOf("socks") === 0 ? 1080 : 8080;
  var port = Number(u.port);
  if (!(port > 0 && port < 65536)) port = defaultPort;
  var auth = u.auth ? decodeURIComponent(u.auth) : "";
  return {
    protocol: proto,
    host: u.hostname,
    port: port,
    auth: auth,
    secure: proto === "https",
  };
}

function configure(raw) {
  config = parse(raw);
  return config;
}

function enabled() {
  return !!config;
}

function describe() {
  return config
    ? { protocol: config.protocol, host: config.host, port: config.port, auth: !!config.auth }
    : null;
}

function basicAuth(cfg) {
  if (!cfg || !cfg.auth) return "";
  return "Proxy-Authorization: Basic " + Buffer.from(cfg.auth, "utf8").toString("base64") + "\r\n";
}

function isIpv4(host) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(String(host || ""));
}

function ipv4Bytes(ip) {
  var parts = String(ip).split(".");
  if (parts.length !== 4) return null;
  var out = [];
  for (var i = 0; i < 4; i++) {
    var n = Number(parts[i]);
    if (!isFinite(n) || n < 0 || n > 255) return null;
    out.push(n);
  }
  return out;
}

function tunnelHttp(cfg, targetHost, targetPort, timeoutMs, cb) {
  var sock;
  var done = false;
  function finish(err, s, head) {
    if (done) return;
    done = true;
    if (err && s) {
      try { s.destroy(); } catch (e) {}
    }
    cb(err, s, head);
  }
  try {
    sock = net.connect(cfg.port, cfg.host);
  } catch (e) {
    return finish(e);
  }
  sock.setTimeout(timeoutMs, function () {
    finish(new Error("proxy timeout"), sock);
  });
  sock.on("error", function (e) {
    finish(e, sock);
  });
  sock.on("close", function () {
    finish(new Error("proxy closed"), sock);
  });
  sock.on("connect", function () {
    var req =
      "CONNECT " +
      targetHost +
      ":" +
      targetPort +
      " HTTP/1.1\r\nHost: " +
      targetHost +
      ":" +
      targetPort +
      "\r\n" +
      basicAuth(cfg) +
      "\r\n";
    sock.write(req);
  });
  var buf = "";
  sock.on("data", function onData(chunk) {
    buf += chunk.toString("latin1");
    if (buf.length > 8192) {
      sock.removeListener("data", onData);
      return finish(new Error("proxy header too large"), sock);
    }
    var idx = buf.indexOf("\r\n\r\n");
    if (idx === -1) return;
    sock.removeListener("data", onData);
    sock.setTimeout(0);
    var statusLine = buf.slice(0, idx).split("\r\n")[0] || "";
    var code = parseInt(statusLine.split(" ")[1], 10);
    var extra = buf.slice(idx + 4);
    if (code !== 200) {
      return finish(new Error("proxy CONNECT " + (code || "sin respuesta")), sock);
    }
    finish(null, sock, extra);
  });
}

function tunnelSocks5(cfg, targetHost, targetPort, timeoutMs, cb) {
  var sock;
  var done = false;
  function finish(err, s) {
    if (done) return;
    done = true;
    if (err && s) {
      try { s.destroy(); } catch (e) {}
    }
    cb(err, s);
  }
  try {
    sock = net.connect(cfg.port, cfg.host);
  } catch (e) {
    return finish(e);
  }
  sock.setTimeout(timeoutMs, function () {
    finish(new Error("socks5 timeout"), sock);
  });
  sock.on("error", function (e) {
    finish(e, sock);
  });
  sock.on("close", function () {
    finish(new Error("socks5 closed"), sock);
  });

  var hasAuth = !!cfg.auth;
  var step = 0;
  var acc = Buffer.alloc(0);

  function sendConnect() {
    var portBuf = Buffer.from([(targetPort >> 8) & 255, targetPort & 255]);
    var req;
    if (isIpv4(targetHost)) {
      var ip = ipv4Bytes(targetHost);
      req = Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x01]), Buffer.from(ip), portBuf]);
    } else {
      var hostBuf = Buffer.from(String(targetHost), "utf8");
      req = Buffer.concat([
        Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]),
        hostBuf,
        portBuf,
      ]);
    }
    step = 2;
    sock.write(req);
  }

  sock.on("connect", function () {
    var methods = hasAuth ? Buffer.from([0x05, 0x02, 0x00, 0x02]) : Buffer.from([0x05, 0x01, 0x00]);
    sock.write(methods);
  });

  sock.on("data", function onData(chunk) {
    acc = Buffer.concat([acc, chunk]);
    if (step === 0) {
      if (acc.length < 2) return;
      var ver = acc[0];
      var method = acc[1];
      acc = acc.slice(2);
      if (ver !== 0x05 || method === 0xff) {
        sock.removeListener("data", onData);
        return finish(new Error("socks5 auth rejected"), sock);
      }
      if (method === 0x02) {
        if (!hasAuth) {
          sock.removeListener("data", onData);
          return finish(new Error("socks5 requires auth"), sock);
        }
        var sep = cfg.auth.indexOf(":");
        var user = sep >= 0 ? cfg.auth.slice(0, sep) : cfg.auth;
        var pass = sep >= 0 ? cfg.auth.slice(sep + 1) : "";
        var uBuf = Buffer.from(user, "utf8");
        var pBuf = Buffer.from(pass, "utf8");
        step = 1;
        sock.write(Buffer.concat([Buffer.from([0x01, uBuf.length]), uBuf, Buffer.from([pBuf.length]), pBuf]));
        return;
      }
      sendConnect();
      return;
    }
    if (step === 1) {
      if (acc.length < 2) return;
      var status = acc[1];
      acc = acc.slice(2);
      if (status !== 0x00) {
        sock.removeListener("data", onData);
        return finish(new Error("socks5 auth failed"), sock);
      }
      sendConnect();
      return;
    }
    if (step === 2) {
      if (acc.length < 4) return;
      if (acc[0] !== 0x05 || acc[1] !== 0x00) {
        sock.removeListener("data", onData);
        return finish(new Error("socks5 connect failed (" + acc[1] + ")"), sock);
      }
      var atyp = acc[3];
      var need = 4;
      if (atyp === 0x01) need = 10;
      else if (atyp === 0x04) need = 22;
      else if (atyp === 0x03) {
        if (acc.length < 5) return;
        need = 5 + acc[4] + 2;
      } else {
        sock.removeListener("data", onData);
        return finish(new Error("socks5 invalid atyp"), sock);
      }
      if (acc.length < need) return;
      sock.removeListener("data", onData);
      sock.setTimeout(0);
      finish(null, sock);
    }
  });
}

function tunnelSocks4(cfg, targetHost, targetPort, timeoutMs, cb) {
  var sock;
  var done = false;
  function finish(err, s) {
    if (done) return;
    done = true;
    if (err && s) {
      try { s.destroy(); } catch (e) {}
    }
    cb(err, s);
  }
  try {
    sock = net.connect(cfg.port, cfg.host);
  } catch (e) {
    return finish(e);
  }
  sock.setTimeout(timeoutMs, function () {
    finish(new Error("socks4 timeout"), sock);
  });
  sock.on("error", function (e) {
    finish(e, sock);
  });
  sock.on("close", function () {
    finish(new Error("socks4 closed"), sock);
  });
  sock.on("connect", function () {
    var portBuf = Buffer.from([(targetPort >> 8) & 255, targetPort & 255]);
    var req;
    if (isIpv4(targetHost)) {
      var ip = ipv4Bytes(targetHost);
      req = Buffer.concat([Buffer.from([0x04, 0x01]), portBuf, Buffer.from(ip), Buffer.from([0x00])]);
    } else {
      var hostBuf = Buffer.from(String(targetHost) + "\0", "utf8");
      req = Buffer.concat([
        Buffer.from([0x04, 0x01]),
        portBuf,
        Buffer.from([0x00, 0x00, 0x00, 0x01, 0x00]),
        hostBuf,
      ]);
    }
    sock.write(req);
  });
  var acc = Buffer.alloc(0);
  sock.on("data", function onData(chunk) {
    acc = Buffer.concat([acc, chunk]);
    if (acc.length < 8) return;
    sock.removeListener("data", onData);
    sock.setTimeout(0);
    if (acc[1] !== 0x5a) {
      return finish(new Error("socks4 rejected (" + acc[1] + ")"), sock);
    }
    finish(null, sock);
  });
}

function tunnelWithConfig(cfg, targetHost, targetPort, timeoutMs, cb) {
  var t = timeoutMs || 15000;
  if (cfg.protocol === "socks5" || cfg.protocol === "socks5h") {
    return tunnelSocks5(cfg, targetHost, targetPort, t, cb);
  }
  if (cfg.protocol === "socks4" || cfg.protocol === "socks4a") {
    return tunnelSocks4(cfg, targetHost, targetPort, t, cb);
  }
  return tunnelHttp(cfg, targetHost, targetPort, t, cb);
}

function connectionFor(cfg, secure, targetHost, targetPort, servername, timeoutMs, cb) {
  tunnelWithConfig(cfg, targetHost, targetPort, timeoutMs, function (err, sock) {
    if (err) return cb(err);
    if (!secure) return cb(null, sock);
    var tlsSock;
    var done = false;
    function finish(e, s) {
      if (done) return;
      done = true;
      cb(e, s);
    }
    try {
      tlsSock = tls.connect(
        { socket: sock, servername: servername || targetHost, rejectUnauthorized: false },
        function () {
          finish(null, tlsSock);
        }
      );
    } catch (e) {
      try { sock.destroy(); } catch (de) {}
      return finish(e);
    }
    tlsSock.on("error", function (e) {
      try { sock.destroy(); } catch (de) {}
      finish(e);
    });
  });
}

function agentFromConfig(cfg, secure, defaultHost, defaultPort, timeoutMs) {
  if (!cfg) return undefined;
  var agent = new (secure ? https.Agent : http.Agent)({ keepAlive: false, maxSockets: 8 });
  agent.createConnection = function (opts, cb) {
    var host = (opts && (opts.host || opts.hostname)) || defaultHost;
    var port = (opts && opts.port) || defaultPort || (secure ? 443 : 80);
    var sni = (opts && opts.servername) || host;
    connectionFor(cfg, !!secure, host, Number(port), sni, timeoutMs || 15000, cb);
  };
  return agent;
}

function agentFor(secure, defaultHost, defaultPort) {
  return agentFromConfig(config, secure, defaultHost, defaultPort, 15000);
}

function agentForProxy(proxyUrl, secure, defaultHost, defaultPort, timeoutMs) {
  var cfg = typeof proxyUrl === "string" ? parse(proxyUrl) : proxyUrl;
  return agentFromConfig(cfg, secure, defaultHost, defaultPort, timeoutMs || 8000);
}

function probeProxy(proxyUrl, targetHost, targetPort, timeoutMs, cb) {
  var cfg = typeof proxyUrl === "string" ? parse(proxyUrl) : proxyUrl;
  if (!cfg) return cb(new Error("invalid proxy"));
  var start = Date.now();
  tunnelWithConfig(cfg, targetHost, targetPort, timeoutMs || 4500, function (err, sock) {
    if (sock) {
      try { sock.destroy(); } catch (e) {}
    }
    if (err) return cb(err);
    cb(null, { proxy: proxyUrl, ms: Date.now() - start });
  });
}

module.exports = {
  configure: configure,
  enabled: enabled,
  describe: describe,
  agentFor: agentFor,
  agentForProxy: agentForProxy,
  probeProxy: probeProxy,
  parse: parse,
};
