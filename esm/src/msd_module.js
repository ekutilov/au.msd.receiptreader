import connectorPrototype from "./components/connectorPrototype.js"

import connectors from "./connectors/connectors.js"

// Precompile connector URL match patterns to optimize return_connector matching.
// This avoids:
// 1. Invoking each connector's factory function multiple times.
// 2. Heavy URLPattern polyfill parsing and compilation overhead.
// 3. Regular expression compilation on every check.
const precompiledConnectors = connectors.map(el => {
    const config = el();
    const matchers = (config.url_match_pattern || []).map(pattern => {
        if (pattern === '<all_urls>') {
            return /^(?:https?|file|ftp):\/\/[^\s]+$/;
        }
        const match = pattern.match(/^(\*|https?|file|ftp):\/\/([^\/]+)(\/.*)$/);
        if (!match) {
            // Fallback to a safer regex translation if pattern is not standard
            const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
            const regexStr = '^' + escaped.replace(/\*/g, '.*') + '$';
            return new RegExp(regexStr);
        }
        const [, scheme, host, path] = match;

        let schemeRegex = scheme;
        if (scheme === '*') {
            schemeRegex = 'https?';
        }

        let hostRegex = '';
        if (host === '*') {
            hostRegex = '[^/]+';
        } else if (host.startsWith('*.')) {
            const baseHost = host.slice(2).replace(/[.+^${}()|[\]\\]/g, '\\$&');
            hostRegex = '(?:[^/.]+\\.)*' + baseHost;
        } else {
            hostRegex = host.replace(/[.+^${}()|[\]\\]/g, '\\$&');
        }

        const pathRegex = path.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');

        return new RegExp('^' + schemeRegex + ':\\/\\/' + hostRegex + pathRegex + '$');
    });
    return {
        factory: el,
        matchers
    };
});

function return_connector(url) { // what handler/connector to be used for the given url

    const matched = precompiledConnectors.find(item =>
        item.matchers.some(regex => regex.test(url))
    );
    
    if (!matched) {
        console.log("No connector for the page is found. Url: ", JSON.stringify(url)) 
        return null;
    } 

    return matched.factory;
}


export default {

    config: {},
    _logger: console,
    get logger() {
        if (this._logger === console) {
            // Automatically wrap default console to support msd-error event
            this.load_custom_logger(console);
        }
        return this._logger;
    },
    set logger(val) {
        this._logger = val;
    },
    store: {},
    _connector: null,
    get connector() { 
        if (this._connector) return this._connector

        const app = this

        const url = window.location.href

        const connectorConstructor = return_connector(url)

        if (connectorConstructor) {

            this._connector = Object.assign(Object.create(connectorPrototype(app)), connectorConstructor(app))

            if (this._connector.init) {
                this._connector.init()
            }

        }        

        return this._connector
    },
    async load_custom_config(config_object) {
        this.config = { ...this.config, ...config_object }
    },
    get_supported_connectors() {
        return connectors.map(connectorFn => {
            const config = connectorFn();
            const patterns = config.url_match_pattern || [];
            let baseUrl = "";
            if (patterns.length > 0) {
                baseUrl = patterns[0]
                    .replace(/^[a-z\*]+:\/\//i, '') // remove protocol
                    .replace(/^(\*\.|www\.)/i, '')  // remove *. or www.
                    .split('/')[0];                // remove path
            }

            return {
                id: config.id,
                name: config.name,
                url: baseUrl,
                patterns: patterns,
                enabled: config.enabled !== false // default to true if not specified
            };
        });
    },
    async load_custom_logger(logger_object) {
        // Create a new logger object that inherits from the provided logger or the default console
        const base_logger = logger_object || console;
        const wrapped_logger = Object.create(base_logger);

        for (const method of ['log', 'debug', 'warn', 'error']) {
            const original_method = base_logger[method] || console[method];

            wrapped_logger[method] = function(...args) {
                if (original_method) original_method.apply(base_logger, args);
                if (method !== 'error') return;

                let message = '';
                let error = null;

                for (const arg of args) {
                    if (typeof arg === 'string' && message === 'Unknown error') {
                        message = message + arg;
                    } else if (arg instanceof Error) {
                        error = arg;
                        message = message + ' ' + arg.message + JSON.stringify(arg.stack);
                    } else if (arg && typeof arg === 'object' && !error) {
                        error = arg;
                        message = message + ' ' + JSON.stringify(arg);
                    }
                }

                if (message.trim() === '') {
                    message = 'Unknown error';
                }

                window.dispatchEvent(new CustomEvent('msd-error', {
                    detail: { message, error, ts: Date.now() }
                }));
            };
        }

        this.logger = wrapped_logger;
    }
}