(function () {
    "use strict";

    var measurementId = "G-RC3VWLTENN";
    if (window.__ajartivoGa4Loaded) return;
    window.__ajartivoGa4Loaded = true;

    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function () {
        window.dataLayer.push(arguments);
    };

    window.gtag("js", new Date());
    window.gtag("config", measurementId, {
        send_page_view: true,
        allow_google_signals: false,
        allow_ad_personalization_signals: false
    });

    var script = document.createElement("script");
    script.async = true;
    script.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(measurementId);
    document.head.appendChild(script);

    window.AjArtivoAnalytics = {
        track: function (eventName, parameters) {
            if (typeof eventName !== "string" || !/^[a-z][a-z0-9_]{0,39}$/.test(eventName)) return;
            var safe = {};
            var source = parameters && typeof parameters === "object" ? parameters : {};
            Object.keys(source).forEach(function (key) {
                if (/email|user.?id|phone|address|token|signature|full.?name|first.?name|last.?name/i.test(key)) return;
                var value = source[key];
                if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
                    safe[key] = value;
                } else if (Array.isArray(value)) {
                    safe[key] = value.slice(0, 20).map(function (item) {
                        if (!item || typeof item !== "object") return item;
                        var clean = {};
                        ["item_id", "item_name", "item_category", "price", "quantity"].forEach(function (field) {
                            if (item[field] !== undefined) clean[field] = item[field];
                        });
                        return clean;
                    });
                }
            });
            window.gtag("event", eventName, safe);
        }
    };
})();
