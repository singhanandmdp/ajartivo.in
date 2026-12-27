
/* Give transparent PNG artwork a soft, artwork-matched presentation canvas. */
if (!window.applyArtMatchedCanvas) {
    window.applyArtMatchedCanvas = function (root) {
        const scope = root && root.querySelectorAll ? root : document;
        scope.querySelectorAll(".homepage-card-media .homepage-card-image").forEach((img) => {
            if (img.dataset.canvasScan === "done") return;
            img.dataset.canvasScan = "done";
            const media = img.closest(".homepage-card-media");
            if (!media) return;
            const badge = media.querySelector(".homepage-type-chip");
            const source = (img.currentSrc || img.src || "").split("?")[0].toLowerCase();
            const isPng = /\\.png$/.test(source) || (badge && badge.textContent.trim().toLowerCase() === "png");
            if (!isPng) return;
            media.classList.add("has-transparent-art");
            const paint = () => {
                if (!img.naturalWidth || !img.naturalHeight) return;
                try {
                    const canvas = document.createElement("canvas");
                    canvas.width = 24; canvas.height = 24;
                    const ctx = canvas.getContext("2d", { willReadFrequently: true });
                    ctx.drawImage(img, 0, 0, 24, 24);
                    const pixels = ctx.getImageData(0, 0, 24, 24).data;
                    let transparent = 0, count = 0, red = 0, green = 0, blue = 0;
                    for (let i = 0; i < pixels.length; i += 4) {
                        if (pixels[i + 3] < 220) { transparent++; continue; }
                        const brightness = (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
                        if (brightness < 18 || brightness > 247) continue;
                        red += pixels[i]; green += pixels[i + 1]; blue += pixels[i + 2]; count++;
                    }
                    if (transparent < 24 * 24 * 0.08 || !count) return;
                    const pastel = [red / count, green / count, blue / count].map(v => Math.round(v * 0.22 + 255 * 0.78));
                    media.style.setProperty("--art-canvas", "rgb(" + pastel.join(" ") + ")");
                    media.classList.add("has-art-colour");
                } catch (error) {
                    /* Keep the visible checkerboard when cross-origin sampling is blocked. */
                }
            };
            if (img.complete) paint();
            else img.addEventListener("load", paint, { once: true });
        });
    };
}

﻿(function () {
    const services = window.AjArtivoSupabase;
    const resolveUrl = typeof window.AjArtivoResolveUrl === "function"
        ? window.AjArtivoResolveUrl
        : function (path) {
            const input = String(path || "");
            const suffixMatch = input.match(/^([^?#]*)([?#].*)?$/);
            const normalizedPath = String(suffixMatch ? suffixMatch[1] : input)
                .replace(/\/index\.html(?=([?#]|$))/i, "/")
                .replace(/\.html(?=([?#]|$))/i, "");
            const suffix = suffixMatch && suffixMatch[2] ? suffixMatch[2] : "";

            if (normalizedPath.startsWith("/product/")) {
                const slug = normalizedPath.slice("/product/".length).replace(/\/+$/, "");
                if (slug) {
                    return `/product/${encodeURIComponent(slug)}${suffix}`;
                }
            }

            if (normalizedPath === "/product") {
                return `/product${suffix}`;
            }

            if (normalizedPath.startsWith("/product?")) {
                return `/product${suffix}`;
            }

            return `${normalizedPath}${suffix}`;
        };
    if (!services) return;

    const designTitleElement = document.getElementById("productTitle");
    if (!designTitleElement) return;

    const params = new URLSearchParams(window.location.search);
    const rememberedProductId = readRememberedProductId();
    const requestedId = cleanText(params.get("id"));
    const requestedSlug = cleanText(params.get("slug")) || extractPathSlug();
    const hasExplicitRequest = Boolean(requestedId || requestedSlug);
    const designId = requestedId || (!hasExplicitRequest ? rememberedProductId : "");
    const designSlug = requestedSlug || (!hasExplicitRequest ? readRememberedProductSlug() : "");
    let currentDesign = null;
    let refreshTimerId = null;
    let accessRequestId = 0;
    let currentAccessPromise = null;
    let currentAccessState = createAccessState();
    let actionSequence = 0;
    let actionFeedbackTimerId = 0;
    let shareToastTimerId = 0;
    let trackedViewDesignId = "";

    initPage();
    bindLiveRefresh();
    bindPurchaseStateEvents();

    async function initPage() {
        bindStaticInteractions();
        warmProductCache();

        try {
            const fallbackDesigns = await loadFallbackDesigns();

            if (!designId && !designSlug) {
                console.error("Product lookup skipped because the URL is missing both slug and id.", {
                    pathname: window.location.pathname,
                    search: window.location.search
                });
                currentDesign = services.normalizeDesign(buildFallbackDesign("ajartivo-product"));
                renderDesign(currentDesign);
                bindActionButton(null, createAccessState());
                return;
            }

            if (!currentDesign && designId) {
                currentDesign = await safeFetchDesignById(designId);
            }

            if (!currentDesign && designSlug && typeof services.fetchDesignBySlug === "function") {
                currentDesign = await safeFetchDesignBySlug(designSlug);
            }

            if (!currentDesign && designSlug && !designId && typeof services.fetchDesignById === "function") {
                currentDesign = await safeFetchDesignById(designSlug);
            }

            if (!currentDesign) {
                currentDesign = findFallbackDesign(fallbackDesigns, designId, designSlug);
            }

            if (!currentDesign) {
                console.warn("Product lookup fell back to a placeholder design.", {
                    requestedId: designId,
                    requestedSlug: designSlug
                });
                currentDesign = buildFallbackDesign(designSlug || designId);
            }

            currentDesign = services.normalizeDesign(currentDesign);
            renderDesign(currentDesign);
            if (currentDesign && currentDesign.is_placeholder === true) {
                bindActionButton(null, createAccessState());
                return;
            }
            trackDesignView(currentDesign);

            const asyncTasks = [
                loadRelatedDesigns(currentDesign.id).catch(function (error) {
                    console.error("Related designs load failed:", error);
                }),
                bindWishlistButton(currentDesign).catch(function (error) {
                    console.error("Wishlist binding failed:", error);
                })
            ];

            if (!isFreeDesign(currentDesign)) {
                asyncTasks.push(refreshDesignAccess(currentDesign).catch(function (error) {
                    console.error("Design access refresh failed:", error);
                }));
            } else {
                currentAccessState = deriveInitialAccessState(currentDesign);
                currentDesign = applyAccessState(currentDesign, currentAccessState);
                updateAccessUi(currentDesign, currentAccessState);
            }

            await Promise.allSettled(asyncTasks);
        } catch (error) {
            console.error("Design load failed:", error);
            if (!currentDesign) {
                setText("productTitle", "Unable to load design");
                setText("productDescription", "Please try again later.");
                bindActionButton(null, createAccessState());
                return;
            }
        }
    }

    function bindLiveRefresh() {
        if (document.body.dataset.designLiveBound === "true") {
            return;
        }

        window.addEventListener("ajartivo:designs-changed", function () {
            if (refreshTimerId) {
                window.clearTimeout(refreshTimerId);
            }

            refreshTimerId = window.setTimeout(function () {
                initPage();
            }, 250);
        });

        document.body.dataset.designLiveBound = "true";
    }

    function bindPurchaseStateEvents() {
        if (document.body.dataset.designPurchaseBound === "true") {
            return;
        }

            window.addEventListener("ajartivo:purchase-completed", function (event) {
            const detail = event && event.detail ? event.detail : {};
            if (!currentDesign || String(detail.designId) !== String(currentDesign.id)) {
                return;
            }

            currentAccessState = createAccessState({
                loading: false,
                checked: true,
                hasAccess: true,
                reason: "purchased",
                userEmail: cleanText(detail.userEmail).toLowerCase()
            });
            currentDesign = applyAccessState(currentDesign, currentAccessState);
            updateAccessUi(currentDesign, currentAccessState);
            updateActionFeedback({
                visible: true,
                state: "success",
                label: "Purchase Complete",
                message: "Your design is unlocked and ready to download."
            });
        });

        window.addEventListener("ajartivo:session-changed", function () {
            if (!currentDesign) {
                return;
            }

            if (isFreeDesign(currentDesign)) {
                currentAccessState = deriveInitialAccessState(currentDesign);
                currentDesign = applyAccessState(currentDesign, currentAccessState);
                updateAccessUi(currentDesign, currentAccessState);
                return;
            }

            refreshDesignAccess(currentDesign);
        });

        window.addEventListener("ajartivo:account-updated", function () {
            if (!currentDesign) {
                return;
            }

            if (isFreeDesign(currentDesign)) {
                currentAccessState = deriveInitialAccessState(currentDesign);
                currentDesign = applyAccessState(currentDesign, currentAccessState);
                updateAccessUi(currentDesign, currentAccessState);
                return;
            }

            refreshDesignAccess(currentDesign);
        });

        document.body.dataset.designPurchaseBound = "true";
    }

    function renderDesign(product) {
        const isPlaceholder = product && product.is_placeholder === true;
        const seoBaseTitle = getProductSeoBaseTitle(product);
        const title = isPlaceholder ? "Product Not Found" : seoBaseTitle;
        const seoTitle = `${title} - AJartivo`;
        const description = isPlaceholder
            ? "The requested product could not be found on AJartivo."
            : getProductSeoDescription(product, title);
        const type = isPlaceholder ? "Unavailable" : String(product.category || "OTHER").toUpperCase();
        const price = Number(product.price || 0);
        const amount = isPlaceholder ? "Unavailable" : (isFreeDesign(product) ? "Free" : `Rs. ${price}`);
        const seoImage = getSeoImageUrl(product, title);
        const productUrl = getProductUrl(product);

        console.log("SEO Product Loaded:", product);

        window.AjArtivoCurrentProduct = product || null;
        window.AjArtivoCurrentProductUrl = productUrl || window.location.href;
        window.AjArtivoCurrentProductTitle = title;

        if (productUrl && stripUrlHash(window.location.href) !== stripUrlHash(productUrl)) {
            window.history.replaceState({}, "", productUrl);
        }

        document.title = seoTitle;
        setText("productTitle", title);
        setText("productDescription", description);
        setText("productTypeChip", type);
        setText("productPrice", amount);
        setText("productPriceNote", isPlaceholder ? "The requested product could not be found on AJartivo." : "Checking price and access details.");
        setText("galleryFormat", type);
        setText("galleryAccess", isPlaceholder ? "Unavailable" : "...");
        setText("galleryViews", String(Number(product.views || 0)));
        setText("galleryDownloads", String(Number(product.downloads || 0)));

        try {
            updateProductSeo(product, {
                title: seoTitle,
                description: description,
                image: seoImage
            });
        } catch (error) {
            console.warn("Product SEO update failed:", error);
        }

        try {
            renderFeatures(product, type);
        } catch (error) {
            console.warn("Product feature render failed:", error);
        }

        try {
            renderGalleryCaption(product, type);
        } catch (error) {
            console.warn("Product gallery caption render failed:", error);
        }

        try {
            renderThumbnails(getDesignImages(product), title);
        } catch (error) {
            console.warn("Product thumbnail render failed:", error);
        }

        try {
            resetActionFeedback();
            updateAccessUi(product, deriveInitialAccessState(product));
        } catch (error) {
            console.warn("Product access UI update failed:", error);
        }
    }

    async function trackDesignView(product) {
        const normalizedProduct = services.normalizeDesign(product);
        const designId = cleanText(normalizedProduct && normalizedProduct.id);

        if (!designId || trackedViewDesignId === designId) {
            return null;
        }

        if (!window.AjArtivoPayment || typeof window.AjArtivoPayment.recordDesignView !== "function") {
            return null;
        }

        try {
            const response = await window.AjArtivoPayment.recordDesignView(designId);
            const responseDesign = response && response.design ? services.normalizeDesign(response.design) : null;

            trackedViewDesignId = designId;

            if (responseDesign) {
                currentDesign = applyAccessState({
                    ...normalizedProduct,
                    views: responseDesign.views,
                    downloads: responseDesign.downloads
                }, currentAccessState || createAccessState());
                setText("galleryViews", String(Number(responseDesign.views || currentDesign.views || 0)));
                setText("galleryDownloads", String(Number(responseDesign.downloads || currentDesign.downloads || 0)));
            }
        } catch (error) {
            console.warn("Design view tracking failed:", error);
        }

        return null;
    }

    async function refreshDesignAccess(product) {
        const normalizedProduct = services.normalizeDesign(product);
        if (isFreeDesign(normalizedProduct)) {
            currentAccessState = deriveInitialAccessState(normalizedProduct);
            currentDesign = applyAccessState(normalizedProduct, currentAccessState);
            updateAccessUi(currentDesign, currentAccessState);
            currentAccessPromise = null;
            return currentDesign;
        }

        const requestId = accessRequestId + 1;
        accessRequestId = requestId;

        currentAccessState = createAccessState({
            loading: true,
            checked: false,
            hasAccess: false,
            reason: "checking",
            userEmail: getCurrentUserEmail()
        });
        updateAccessUi(normalizedProduct, currentAccessState);

        currentAccessPromise = resolveDesignAccess(normalizedProduct);
        const resolvedAccess = await currentAccessPromise;
        if (requestId !== accessRequestId) {
            return currentDesign;
        }

        currentAccessState = resolvedAccess;
        currentDesign = applyAccessState(normalizedProduct, resolvedAccess);
        updateAccessUi(currentDesign, resolvedAccess);
        currentAccessPromise = null;
        return currentDesign;
    }

    async function resolveDesignAccess(product) {
        const userSession = getCurrentUserSession();
        if (!userSession) {
            return createAccessState({
                loading: false,
                checked: true,
                hasAccess: false,
                reason: "login_required",
                userEmail: "",
                message: isFreeDesign(product)
                    ? "Log in to download this free design."
                    : "Log in first to review your access options."
            });
        }

        if (window.AjArtivoPayment && typeof window.AjArtivoPayment.fetchDownloadAccess === "function") {
            try {
                const authSession = await services.getAuthSession({ sync: false });
                const summary = await window.AjArtivoPayment.fetchDownloadAccess(product.id, {
                    id: cleanText(authSession && authSession.user && authSession.user.id),
                    email: cleanText(authSession && authSession.user && authSession.user.email).toLowerCase(),
                    accessToken: cleanText(authSession && authSession.access_token)
                });

                return createAccessState({
                    loading: false,
                    checked: true,
                    hasAccess: Boolean(summary && summary.access && summary.access.allowed),
                    reason: cleanText(summary && summary.access && summary.access.status) || "restricted",
                    userEmail: cleanText(userSession.email).toLowerCase(),
                    message: cleanText(summary && summary.access && summary.access.message),
                    freeRemaining: Number(summary && summary.account && summary.account.free_download_remaining || 0),
                    weeklyPremiumRemaining: Number(summary && summary.account && summary.account.weekly_premium_remaining || 0),
                    premiumActive: Boolean(summary && summary.account && summary.account.premium_active),
                    canBuy: Boolean(summary && summary.access && summary.access.can_buy),
                    canUpgrade: Boolean(summary && summary.access && summary.access.can_upgrade)
                });
            } catch (error) {
                console.error("Access summary load failed:", error);

                return createAccessState({
                    loading: false,
                    checked: true,
                    hasAccess: false,
                    reason: "unavailable",
                    userEmail: cleanText(userSession.email).toLowerCase(),
                    message: resolveAccessFailureMessage(error, product),
                    canBuy: isFreeDesign(product) !== true,
                    canUpgrade: isFreeDesign(product) !== true
                });
            }
        }

        return createAccessState({
            loading: false,
            checked: true,
            hasAccess: false,
            reason: "restricted",
            userEmail: cleanText(userSession.email).toLowerCase(),
            message: "Access could not be confirmed right now."
        });
    }

    function updateAccessUi(product, accessState) {
        const normalizedProduct = applyAccessState(product, accessState);
        const type = String(normalizedProduct.category || "OTHER").toUpperCase();
        const isFree = isFreeDesign(normalizedProduct);
        const unlocked = hasDownloadAccess(normalizedProduct);

        setText("galleryAccess", isFree ? "Free" : unlocked ? "Unlocked" : "Premium");
        setText("productPriceNote", resolvePriceNote(normalizedProduct, accessState));
        setText("membershipBadge", accessState && accessState.premiumActive ? "Premium Active" : "Free Member");
        setText("freeDownloadRemaining", formatAccessLimit(accessState && accessState.freeRemaining, "Open access", "remaining"));
        setText("weeklyPremiumRemaining", formatAccessLimit(accessState && accessState.weeklyPremiumRemaining, "No premium allowance", "left"));
        setText("downloadAccessStatus", resolveAccessHeadline(normalizedProduct, accessState));
        renderFeatures(normalizedProduct, type);
        renderGalleryCaption(normalizedProduct, type, accessState);
        bindActionButton(normalizedProduct, accessState);
    }

    function resolvePriceNote(product, accessState) {
        if (accessState && cleanText(accessState.message)) {
            return accessState.message;
        }

        const signedIn = Boolean(getCurrentUserEmail());

        if (isFreeDesign(product)) {
            if (!signedIn) {
                return "Login is required before any download starts.";
            }
            return "Your free file is ready for secure instant download.";
        }

        if (hasDownloadAccess(product)) {
            return "Purchase verified. Your download is unlocked.";
        }

        if (!signedIn) {
            return "Login is required before any download starts.";
        }

        return "Secure access is being handled automatically for this design.";
    }

    function resolveAccessHeadline(product, accessState) {
        if (accessState && accessState.premiumActive) {
            return isFreeDesign(product)
                ? "Premium access: unlimited free downloads"
                : "Premium access with monthly premium allowance";
        }

        if (hasDownloadAccess(product)) {
            return "Download unlocked for your account";
        }

        if (isFreeDesign(product)) {
            return "Logged-in users can download this file";
        }

        return "Premium design with secure account-based access";
    }

    function resolveAccessFailureMessage(error, product) {
        const message = cleanText(error && error.message).toLowerCase();

        if (message.includes("did not respond in time") || message.includes("timeout") || message.includes("aborted")) {
            return isFreeDesign(product)
                ? "Access check timed out. Tap Download to try again."
                : "Access check timed out. Tap Download Options to try again.";
        }

        if (message.includes("not reachable") || message.includes("failed to fetch") || message.includes("network")) {
            return isFreeDesign(product)
                ? "Access service is unavailable. Tap Download to retry."
                : "Access service is unavailable. Tap Download Options to retry.";
        }

        return isFreeDesign(product)
            ? "Access could not be confirmed right now. Tap Download to retry."
            : "Access could not be confirmed right now. Tap Download Options to retry.";
    }

    function deriveInitialAccessState(product) {
        if (hasDownloadAccess(product)) {
            return createAccessState({
                loading: false,
                checked: true,
                hasAccess: true,
                reason: "purchased",
                userEmail: getCurrentUserEmail()
            });
        }

        if (!getCurrentUserSession()) {
            return createAccessState({
                loading: false,
                checked: true,
                hasAccess: false,
                reason: "login_required",
                userEmail: "",
                message: isFreeDesign(product)
                    ? "Log in to download this free design."
                    : "Log in first to review your access options."
            });
        }

        return createAccessState({
            loading: true,
            checked: false,
            hasAccess: false,
            reason: "checking",
            userEmail: getCurrentUserEmail()
        });
    }

    function applyAccessState(product, accessState) {
        const normalizedProduct = services.normalizeDesign(product);
        const isPurchased = Boolean(
            normalizedProduct.isPurchased === true ||
            normalizedProduct.is_purchased === true ||
            (accessState && accessState.reason === "purchased")
        );
        const hasAccess = Boolean(accessState && accessState.hasAccess);

        return services.normalizeDesign({
            ...normalizedProduct,
            has_access: hasAccess,
            isPurchased: isPurchased,
            is_purchased: isPurchased,
            premium_active: Boolean(accessState && accessState.premiumActive),
            free_download_remaining: Number(accessState && accessState.freeRemaining || 0),
            weekly_premium_remaining: Number(accessState && accessState.weeklyPremiumRemaining || 0),
            access_message: cleanText(accessState && accessState.message),
            can_buy: Boolean(accessState && accessState.canBuy),
            can_upgrade: Boolean(accessState && accessState.canUpgrade)
        });
    }

    function createAccessState(overrides) {
        return {
            loading: false,
            checked: false,
            hasAccess: false,
            reason: "unknown",
            userEmail: "",
            message: "",
            freeRemaining: 0,
            weeklyPremiumRemaining: 0,
            premiumActive: false,
            canBuy: false,
            canUpgrade: false,
            ...(overrides || {})
        };
    }

    async function loadRelatedDesigns(currentId) {
        const relatedGrid = document.getElementById("relatedDesignGrid");
        if (!relatedGrid) return;

        relatedGrid.innerHTML = '<div class="empty-state">Loading related designs...</div>';

        try {
            const designs = await services.fetchRelatedDesigns(currentId, 6);

            if (!designs.length) {
                relatedGrid.innerHTML = '<div class="empty-state">No related designs found.</div>';
                return;
            }

            relatedGrid.innerHTML = designs.map(function (design) {
                const rawTitle = design.title || design.name || "Untitled Design";
                const title = escapeHtml(rawTitle);
                const image = escapeHtml(design.image_url || design.image || resolveUrl("/images/preview1.jpg"));
                const badge = getDesignBadge(design);
                const designUrl = getProductUrl(design);

                return `
                    <article class="design-card homepage-design-card">
                        <a href="${designUrl}" class="card-link homepage-card-link" title="${title}" aria-label="Open product: ${title}">
                            <div class="homepage-card-media">
                                <img src="${image}" alt="${title}" title="${title}" class="homepage-card-image" loading="lazy" decoding="async">
                                <span class="homepage-type-chip file-type ${badge.className}"${badge.styleAttr}>${badge.label}</span>
                                <div class="homepage-card-overlay" aria-hidden="true">
                                    <h3 class="homepage-card-title">${title}</h3>
                                </div>
                            </div>
                            <div class="homepage-card-caption" aria-hidden="true">
                                <h3 class="homepage-card-title">${title}</h3>
                            </div>
                        </a>
                    </article>
                `;
            }).join("");
            window.applyArtMatchedCanvas(relatedGrid);
        } catch (error) {
            console.error("Related designs load failed:", error);
            relatedGrid.innerHTML = '<div class="empty-state">Could not load related designs right now.</div>';
        }
    }

    function renderFeatures(product, type) {
        const featureList = document.getElementById("productFeatures");
        if (!featureList) return;

        const features = [
            `${type} source file ready for creative work`,
            resolveAccessFeature(product),
            product.download_enabled === true ? "Secure delivery after access verification" : "Download link will be added soon",
            `Category: ${type}`
        ];

        featureList.innerHTML = features.map(function (feature) {
            return `<li>${escapeHtml(feature)}</li>`;
        }).join("");
    }

    function renderGalleryCaption(product, type, accessState) {
        const tagRow = document.getElementById("productGalleryTags");
        const note = document.getElementById("productGalleryNote");
        if (!tagRow || !note) return;

        const tags = [
            type,
            isFreeDesign(product) ? "Free Access" : hasDownloadAccess(product) ? "Unlocked" : "Premium",
            product.download_enabled === true ? "Instant Download" : "Coming Soon"
        ];

        tagRow.innerHTML = tags.map(function (tag) {
            return `<span class="product-gallery-tag">${escapeHtml(tag)}</span>`;
        }).join("");

        const fallback = isFreeDesign(product)
            ? "Simple product file with quick login-based download access."
            : "Premium product file with secure access and quick delivery.";
        const message = cleanText(product && product.description) || cleanText(accessState && accessState.message) || fallback;
        note.textContent = shortenText(message, 92);
    }

    function resolveAccessFeature(product) {
        if (isFreeDesign(product)) {
            return "Free design with account-based download";
        }

        if (product.premium_active === true) {
            return Number(product.weekly_premium_remaining || 0) < 0
                ? "Premium membership active with unlimited premium downloads"
                : `Premium membership active with ${Number(product.weekly_premium_remaining || 0)} premium downloads remaining this month`;
        }

        if (hasDownloadAccess(product)) {
            return "Purchased access is unlocked for your account";
        }

        return "Paid license with Buy Now access";
    }

    function renderThumbnails(images, title) {
        const row = document.getElementById("thumbnailRow");
        const previewImages = Array.isArray(images) && images.length
            ? Array.from(new Set(images.map((image) => cleanText(image)).filter(Boolean)))
            : [resolveUrl("/images/preview1.jpg")];
        const primaryImage = previewImages[0];
        setMainPreviewImage(primaryImage, title);

        if (!row) return;

        if (previewImages.length <= 1) {
            row.hidden = true;
            row.innerHTML = "";
            return;
        }

        row.hidden = false;
        row.innerHTML = previewImages.map((image, index) => `
            <button class="thumbnail-btn${index === 0 ? " active" : ""}" type="button" data-preview="${escapeHtml(image)}" aria-label="Show preview ${index + 1}">
                <img src="${escapeHtml(image)}" alt="${escapeHtml(title)} thumbnail ${index + 1}" loading="lazy" decoding="async">
            </button>
        `).join("");

        row.querySelectorAll(".thumbnail-btn").forEach(function (button) {
            button.addEventListener("click", function () {
                const previewUrl = button.dataset.preview || "";
                if (!previewUrl) return;

                setMainPreviewImage(previewUrl, title);
                row.querySelectorAll(".thumbnail-btn").forEach((item) => item.classList.remove("active"));
                button.classList.add("active");
            });
        });
    }

    function updateProductSeo(product, overrides) {
        const seoBaseTitle = getProductSeoBaseTitle(product);
        const seoTitle = cleanText(overrides && overrides.title) || `${seoBaseTitle} - AJartivo`;
        const description = cleanText(overrides && overrides.description) || getProductSeoDescription(product, seoBaseTitle);
        const metaDescription = getProductMetaDescription(product, seoBaseTitle, description);
        const image = cleanText(overrides && overrides.image) || getSeoImageUrl(product, seoBaseTitle);
        const absoluteImage = toAbsoluteUrl(image);
        const canonicalUrl = cleanText(window.AjArtivoCurrentProductUrl) || stripUrlHash(window.location.href);

        document.title = seoTitle;
        setMetaTag("name", "description", metaDescription);
        setMetaTag("property", "og:type", "product");
        setMetaTag("property", "og:title", seoTitle);
        setMetaTag("property", "og:description", metaDescription);
        setMetaTag("property", "og:image", absoluteImage);
        setMetaTag("property", "og:image:alt", seoBaseTitle);
        setMetaTag("property", "og:url", canonicalUrl);
        setMetaTag("property", "og:site_name", "AJartivo");
        setMetaTag("name", "twitter:card", "summary_large_image");
        setMetaTag("name", "twitter:title", seoTitle);
        setMetaTag("name", "twitter:description", metaDescription);
        setMetaTag("name", "twitter:image", absoluteImage);
        setMetaTag("name", "twitter:image:alt", seoBaseTitle);
        updateCanonicalLink(canonicalUrl);
        updateProductJsonLd(product, {
            title: seoBaseTitle,
            description: metaDescription,
            image: absoluteImage,
            url: canonicalUrl
        });

        const productSlug = cleanText(product && product.slug).toLowerCase();
        const isTestProduct = productSlug === "test-2" || productSlug === "test-payment";
        if ((product && product.is_placeholder === true) || isTestProduct) {
            setMetaTag("name", "robots", "noindex,follow");
        } else {
            setMetaTag("name", "robots", "index,follow");
        }
    }

    function updateProductJsonLd(product, data) {
        const script = document.getElementById("productJsonLd");
        if (!script) return;

        const title = cleanText(data && data.title) || getProductSeoBaseTitle(product) || "AJartivo Product";
        const description = cleanText(data && data.description) || cleanText(product && product.description) || "";
        const image = cleanText(data && data.image) || toAbsoluteUrl(getSeoImageUrl(product, title));
        const url = cleanText(data && data.url) || cleanText(window.AjArtivoCurrentProductUrl) || stripUrlHash(window.location.href);
        const price = Number(product && product.price || 0);
        const offer = {
            "@type": "Offer",
            "url": url,
            "priceCurrency": "INR",
            "price": price > 0 ? price : 0,
            "availability": resolveOfferAvailability(product)
        };

        const schema = {
            "@context": "https://schema.org/",
            "@type": "Product",
            "productID": cleanText(product && product.id) || undefined,
            "sku": cleanText(product && product.slug) || undefined,
            "name": title,
            "image": image,
            "description": description,
            "category": cleanText(product && product.category) || undefined,
            "brand": {
                "@type": "Brand",
                "name": "AJartivo"
            },
            "url": url,
            "offers": offer
        };

        script.textContent = JSON.stringify(schema);
    }

    function resolveOfferAvailability(product) {
        if (!product) {
            return "https://schema.org/PreOrder";
        }

        if (isFreeDesign(product) || hasDownloadAccess(product) || product.download_enabled === true) {
            return "https://schema.org/InStock";
        }

        return "https://schema.org/PreOrder";
    }

    function setMetaTag(attributeName, attributeValue, content) {
        const selector = `meta[${attributeName}="${cssEscape(attributeValue)}"]`;
        let tag = document.head.querySelector(selector);

        if (!tag) {
            tag = document.createElement("meta");
            tag.setAttribute(attributeName, attributeValue);
            document.head.appendChild(tag);
        }

        tag.setAttribute("content", content);
    }

    function updateCanonicalLink(url) {
        if (!url) return;

        let link = document.head.querySelector('link[rel="canonical"]');
        if (!link) {
            link = document.createElement("link");
            link.rel = "canonical";
            document.head.appendChild(link);
        }

        link.href = cleanText(url) || stripUrlHash(window.location.href);
    }

    function getProductSeoBaseTitle(product) {
        if (product && product.is_placeholder === true) {
            return "Product Not Found";
        }

        const directTitle = pickBestProductTitle(product);
        const categoryLabel = getProductSeoCategoryLabel(product);
        const tagLabel = pickBestProductTag(product);
        let baseTitle = cleanText(directTitle);

        if (!baseTitle) {
            baseTitle = cleanText(tagLabel) || cleanText(categoryLabel) || "AJartivo Product";
        }

        if (baseTitle && categoryLabel && endsWithInsensitive(baseTitle, categoryLabel)) {
            baseTitle = baseTitle.slice(0, baseTitle.length - categoryLabel.length).trim();
        }

        if (!baseTitle && tagLabel) {
            baseTitle = `${tagLabel}`.trim();
        }

        return baseTitle.replace(/\s+/g, " ").trim() || "AJartivo Product";
    }

    function getProductMetaDescription(product, seoBaseTitle, fullDescription) {
        let text = cleanText(fullDescription)
            .replace(/^product description\s*/i, '')
            .replace(/^[“”"']+/, '')
            .replace(/\s+/g, ' ')
            .trim();

        if (/high-quality design file with clean and professional layout/i.test(text)) {
            const format = cleanText(getProductSeoCategoryLabel(product)) || 'Design';
            const title = cleanText(seoBaseTitle) || 'Creative asset';
            text = title + ' is a ' + format + ' design available on AJartivo. View the preview and choose access for your creative project.';
        }

        if (text.length > 158) {
            let shortened = text.slice(0, 155);
            const lastSpace = shortened.lastIndexOf(' ');
            if (lastSpace > 110) shortened = shortened.slice(0, lastSpace);
            text = shortened.replace(/[.,;:!?-]+$/, '').trim() + '.';
        }

        return text;
    }

    function getProductSeoDescription(product, seoBaseTitle) {
        const explicitDescription = cleanText(product && product.description);
        if (explicitDescription) {
            return explicitDescription;
        }

        const title = cleanText(seoBaseTitle) || getProductSeoBaseTitle(product);
        const categoryLabel = getProductSeoCategoryLabel(product);
        const tags = getProductSeoTags(product).slice(0, 3);
        const parts = [`Download ${title} from AJartivo.`];

        if (categoryLabel) {
            parts.push(`Category: ${categoryLabel}.`);
        }

        if (tags.length) {
            parts.push(`Tags: ${tags.join(", ")}.`);
        }

        return parts.join(" ");
    }

    function getProductSeoCategoryLabel(product) {
        const category = cleanText(product && (product.category || product.type || product.format || product.fileType));
        if (!category) {
            return "";
        }

        const normalized = category.toUpperCase();
        if (normalized.includes("PSD")) return "PSD Design";
        if (normalized.includes("CDR")) return "CDR Template";
        if (normalized.includes("AI")) return "AI Design";
        if (normalized.includes("EPS")) return "EPS Vector";
        if (normalized.includes("PDF")) return "PDF Template";
        if (normalized.includes("PNG") || normalized.includes("JPG") || normalized.includes("JPEG") || normalized.includes("WEBP")) {
            return "Image Asset";
        }

        if (/(design|template|mockup|banner|card|poster|flyer|logo)/i.test(normalized)) {
            return category;
        }

        return `${category} Design`;
    }

    function getProductSeoTags(product) {
        const rawTags = product && product.tags;
        const values = Array.isArray(rawTags)
            ? rawTags
            : typeof rawTags === "string"
                ? rawTags.split(",")
                : [];

        return Array.from(new Set(values.map(cleanText).filter(Boolean)));
    }

    function pickBestProductTitle(product) {
        const candidates = [
            product && product.title,
            product && product.name,
            product && product.product_name
        ].map(cleanText).filter(Boolean);

        return candidates.find(function (value) {
            return !isGenericProductTitle(value);
        }) || "";
    }

    function pickBestProductTag(product) {
        const tags = getProductSeoTags(product);
        return tags.find(function (tag) {
            return !isGenericProductTag(tag);
        }) || tags[0] || "";
    }

    function isGenericProductTitle(value) {
        const text = cleanText(value).toLowerCase();
        if (!text) return true;
        return [
            "ajartivo",
            "product details",
            "product",
            "untitled design",
            "design",
            "loading product details..."
        ].includes(text);
    }

    function isGenericProductTag(value) {
        const text = cleanText(value).toLowerCase();
        if (!text) return true;
        return [
            "ajartivo",
            "product",
            "design",
            "loading"
        ].includes(text);
    }

    function containsInsensitive(value, search) {
        return cleanText(value).toLowerCase().includes(cleanText(search).toLowerCase());
    }

    function endsWithInsensitive(value, suffix) {
        const text = cleanText(value).toLowerCase();
        const needle = cleanText(suffix).toLowerCase();
        return Boolean(text && needle && text.endsWith(needle));
    }

    function getSeoImageUrl(product, fallbackTitle) {
        const candidate = cleanText(
            product && (
                product.image_url ||
                product.image ||
                (Array.isArray(product.gallery) && product.gallery[0]) ||
                (Array.isArray(product.previewImages) && product.previewImages[0])
            )
        );

        if (candidate) {
            return candidate;
        }

        return resolveUrl("/images/preview1.jpg");
    }

    function getProductUrl(product) {
        if (typeof window.AjArtivoBuildProductUrl === "function") {
            return window.AjArtivoBuildProductUrl(product);
        }

        const slug = getDesignSlug(product);

        if (slug) {
            const productPath = `/product/${encodeURIComponent(slug)}`;
            return resolveUrl(productPath);
        }

        return resolveUrl("/product");
    }

    function getDesignSlug(product) {
        if (typeof window.AjArtivoGetDesignSlug === "function") {
            return window.AjArtivoGetDesignSlug(product);
        }

        const explicitSlug = cleanText(product && product.slug);
        if (explicitSlug) {
            return slugify(explicitSlug);
        }

        return slugify(
            cleanText(product && (product.title || product.name || product.product_name || product.category || product.type || product.format || product.fileType))
        );
    }

    function slugify(value, uniqueKey) {
        const base = String(value || "")
            .toLowerCase()
            .replace(/['"]/g, "")
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .replace(/(?:-[a-f0-9]{8})$/i, "") || "ajartivo-product";
        return base;
    }

    function hashText(value) {
        let hash = 2166136261;
        const text = String(value || "");
        for (let index = 0; index < text.length; index += 1) {
            hash ^= text.charCodeAt(index);
            hash = Math.imul(hash, 16777619);
        }

        return (hash >>> 0).toString(16).padStart(8, "0");
    }

    function extractPathSlug() {
        let path = String(window.location.pathname || "");
        const productPrefix = "/product/";
        const productIndex = path.indexOf(productPrefix);

        if (productIndex < 0) {
            return "";
        }

        let slugPart = path.slice(productIndex + productPrefix.length).replace(/\/+$/, "");
        while (slugPart.toLowerCase().startsWith("product/")) {
            slugPart = slugPart.slice("product/".length);
        }

        if (!slugPart) {
            return "";
        }

        const slug = slugPart.split("/")[0];
        try {
            return decodeURIComponent(slug);
        } catch (_error) {
            return slug;
        }
    }

    async function loadFallbackDesigns() {
        try {
            if (typeof services.fetchDesigns === "function") {
                return await services.fetchDesigns({
                    source: "product-fallback",
                    preferCache: false,
                    forceRefresh: true,
                    cacheTtlMs: 0
                });
            }
        } catch (_error) {}

        return [];
    }

    async function safeFetchDesignById(designId) {
        try {
            if (!isUuid(designId)) {
                return await safeFetchDesignBySlug(designId);
            }

            if (typeof services.fetchDesignById !== "function") {
                return null;
            }

            return await services.fetchDesignById(designId);
        } catch (error) {
            console.warn("Design lookup by ID failed:", error);
            return null;
        }
    }

    async function safeFetchDesignBySlug(designSlug) {
        try {
            if (typeof services.fetchDesignBySlug !== "function") {
                return null;
            }

            return await services.fetchDesignBySlug(designSlug);
        } catch (error) {
            console.warn("Design lookup by slug failed:", error);
            return null;
        }
    }

    function findFallbackDesign(designs, designId, designSlug) {
        const designList = Array.isArray(designs) ? designs : [];
        const normalizedId = cleanText(designId);
        const normalizedSlug = cleanText(designSlug);

        if (normalizedId) {
            const byId = designList.find((item) => String(item && item.id) === String(normalizedId));
            if (byId) {
                return byId;
            }
        }

        if (normalizedSlug) {
            const bySlug = designList.find((item) => getDesignSlug(item) === normalizedSlug);
            if (bySlug) {
                return bySlug;
            }
        }

        return null;
    }

    function readRememberedProductSlug() {
        try {
            return cleanText(window.sessionStorage.getItem("ajartivo_last_product_slug"));
        } catch (_error) {
            return "";
        }
    }

    function readRememberedProductId() {
        try {
            return cleanText(window.sessionStorage.getItem("ajartivo_last_product_id"));
        } catch (_error) {
            return "";
        }
    }

    function buildFallbackDesign(slug) {
        return {
            id: cleanText(slug) || "ajartivo-product",
            slug: cleanText(slug) || "ajartivo-product",
            title: "Product Not Found",
            name: "Product Not Found",
            description: "The requested product could not be found on AJartivo.",
            category: "PSD",
            price: 0,
            is_free: true,
            is_placeholder: true,
            image_url: "/images/Hero/hero-bg.jpg",
            previewImages: [
                "/images/Hero/hero-bg.jpg"
            ],
            gallery: [
                "/images/Hero/hero-bg.jpg"
            ],
            views: 0,
            downloads: 0
        };
    }

    function toAbsoluteUrl(value) {
        const text = cleanText(value);
        if (!text) return stripUrlHash(window.location.href);

        try {
            return new URL(text, window.location.href).href;
        } catch (_error) {
            return stripUrlHash(window.location.href);
        }
    }

    function stripUrlHash(value) {
        return String(value || window.location.href).split("#")[0];
    }

    function cssEscape(value) {
        if (window.CSS && typeof window.CSS.escape === "function") {
            return window.CSS.escape(String(value));
        }

        return String(value).replace(/"/g, '\\"');
    }

    function setMainPreviewImage(src, title) {
        const previewBox = document.getElementById("previewTrigger");
        const mainImage = document.getElementById("mainImage");
        const lightboxImage = document.getElementById("lightboxImage");
        if (!previewBox || !mainImage || !src) return;

        previewBox.classList.add("is-loading");
        mainImage.alt = title || "Design Preview";

        const preloader = new Image();
        preloader.onload = function () {
            mainImage.src = src;
            if (lightboxImage) {
                lightboxImage.src = src;
                lightboxImage.alt = `${title || "Design Preview"} zoomed preview`;
            }
            requestAnimationFrame(() => previewBox.classList.remove("is-loading"));
        };
        preloader.onerror = function () {
            mainImage.src = src;
            if (lightboxImage) {
                lightboxImage.src = src;
            }
            previewBox.classList.remove("is-loading");
        };
        preloader.src = src;
    }

    function getDesignImages(product) {
        const images = Array.isArray(product && product.previewImages)
            ? product.previewImages
            : Array.isArray(product && product.gallery)
            ? product.gallery
            : [product && product.image];

        return images
            .map((image) => cleanText(image))
            .filter(Boolean);
    }

    function bindActionButton(product, accessState) {
        const button = document.getElementById("downloadBtn");
        if (!button) return;

        if (!product || !product.id) {
            button.disabled = true;
            button.textContent = "Unavailable";
            button.onclick = null;
            resetActionFeedback();
            return;
        }

        const currentItem = services.normalizeDesign(product);
        const buttonState = resolveActionButtonState(currentItem);

        button.disabled = false;
        button.textContent = buttonState.idleText;
        button.classList.remove("is-loading");
        button.dataset.mode = buttonState.mode;
        button.setAttribute("aria-busy", "false");

        button.onclick = async function () {
            const requestId = actionSequence + 1;
            actionSequence = requestId;
            let activeProduct = currentDesign ? services.normalizeDesign(currentDesign) : currentItem;
            let activeState = resolveActionButtonState(activeProduct);

            if (currentAccessPromise) {
                try {
                    await currentAccessPromise;
                } catch (_error) {
                    // Fall through to the standard action flow and let it handle any retry path.
                }

                activeProduct = currentDesign ? services.normalizeDesign(currentDesign) : activeProduct;
                activeState = resolveActionButtonState(activeProduct);
            }

            try {
                if (activeState.mode === "buy-now" && typeof window.AjArtivoPayment.buyNow === "function") {
                    await window.AjArtivoPayment.buyNow(activeProduct, null, {
                        ui: createFlowUiController(requestId)
                    });
                } else {
                    await window.AjArtivoPayment.startDownloadFlow(activeProduct, {
                        ui: createFlowUiController(requestId)
                    });
                }
            } catch (error) {
                console.error("Download failed:", error);
                updateActionFeedback({
                    visible: true,
                    state: "error",
                    label: "Unable to continue",
                    message: "Please try again in a moment."
                });
                alert("Unable to start the download right now.");
            } finally {
                const refreshedProduct = currentDesign ? services.normalizeDesign(currentDesign) : activeProduct;
                const refreshedState = resolveActionButtonState(refreshedProduct);

                restoreActionButton(button, refreshedState, currentAccessPromise);
            }
        };
    }

    function createFlowUiController(requestId) {
        return {
            setState: function (nextState) {
                if (requestId !== actionSequence) {
                    return;
                }

                const state = nextState || {};
                updateActionFeedback({
                    visible: state.visible !== false,
                    state: state.state || "loading",
                    label: cleanText(state.label) || "Preparing your download...",
                    message: cleanText(state.message) || "Please wait while secure delivery is being prepared.",
                    autoHideMs: Number(state.autoHideMs) || 0
                });
            }
        };
    }

    function setActionButtonBusy(button, label) {
        if (!button) return;
        button.disabled = true;
        button.textContent = cleanText(label) || "Processing...";
        button.setAttribute("aria-busy", "false");
    }

    function restoreActionButton(button, buttonState, isCheckingAccess) {
        if (!button) return;
        button.disabled = false;
        button.textContent = buttonState.idleText;
        button.dataset.mode = buttonState.mode;
        button.classList.remove("is-loading");
        button.setAttribute("aria-busy", isCheckingAccess ? "true" : "false");
    }

    function updateActionFeedback(options) {
        const panel = document.getElementById("productActionStatus");
        const label = document.getElementById("productActionLabel");
        const message = document.getElementById("productActionMessage");
        if (!panel || !label || !message) {
            return;
        }

        const nextState = options || {};
        if (actionFeedbackTimerId) {
            window.clearTimeout(actionFeedbackTimerId);
            actionFeedbackTimerId = 0;
        }

        panel.hidden = nextState.visible === false;
        panel.dataset.state = cleanText(nextState.state) || "loading";
        label.textContent = cleanText(nextState.label) || "Preparing your download...";
        message.textContent = cleanText(nextState.message) || "Please wait while secure delivery is being prepared.";

        if (nextState.autoHideMs && panel.hidden === false) {
            actionFeedbackTimerId = window.setTimeout(function () {
                resetActionFeedback();
            }, Number(nextState.autoHideMs) || 2200);
        }
    }

    function resetActionFeedback() {
        if (actionFeedbackTimerId) {
            window.clearTimeout(actionFeedbackTimerId);
            actionFeedbackTimerId = 0;
        }
        updateActionFeedback({ visible: false });
    }

    function warmProductCache() {
        if (typeof services.preloadDesigns === "function") {
            services.preloadDesigns().catch(function (error) {
                console.error("Product cache warmup failed:", error);
            });
        }
    }

    async function bindWishlistButton(product) {
        const button = document.getElementById("wishlistBtn");
        if (!button || !product || !product.id) return;
        if (!window.AjArtivoPayment || typeof window.AjArtivoPayment.isInWishlist !== "function") {
            button.hidden = true;
            return;
        }

        const updateButtonState = function (saved) {
            button.dataset.saved = saved ? "true" : "false";
            button.textContent = saved ? "Saved in Wishlist" : "Save to Wishlist";
        };

        updateButtonState(await window.AjArtivoPayment.isInWishlist(product.id));

        button.onclick = async function () {
            button.disabled = true;

            try {
                const result = await window.AjArtivoPayment.toggleWishlist(product);
                updateButtonState(Boolean(result && result.saved));
            } catch (error) {
                console.error("Wishlist update failed:", error);
                alert("Unable to update wishlist right now.");
            } finally {
                button.disabled = false;
            }
        };
    }

    function getDesignBadge(product) {
        const format = String(product.category || "").trim().toUpperCase();
        const knownClass = format.toLowerCase();
        const knownFormats = new Set(["psd", "cdr", "ai", "png", "jpg", "jpeg", "pdf", "svg", "eps"]);

        if (format && knownFormats.has(knownClass)) {
            return { label: escapeHtml(format), className: knownClass, styleAttr: "" };
        }

        if (format) {
            return {
                label: escapeHtml(format),
                className: "other",
                styleAttr: ` style="background:${colorFromText(format)};"`
            };
        }

        return {
            label: isFreeDesign(product) ? "FREE" : "PREMIUM",
            className: isFreeDesign(product) ? "free" : "premium",
            styleAttr: ""
        };
    }

    function colorFromText(value) {
        let hash = 0;
        const text = String(value || "");
        for (let index = 0; index < text.length; index += 1) {
            hash = ((hash << 5) - hash) + text.charCodeAt(index);
            hash |= 0;
        }

        const hue = Math.abs(hash) % 360;
        return `hsl(${hue}, 66%, 42%)`;
    }

    function bindStaticInteractions() {
        if (document.body.dataset.designStaticBound === "true") {
            return;
        }

        initPreviewZoom();
        initLightbox();
        initCustomDesignButton();
        initShareButton();
        syncPreviewHint();
        window.addEventListener("resize", syncPreviewHint);

        document.body.dataset.designStaticBound = "true";
    }

    function initPreviewZoom() {
        const previewBox = document.getElementById("previewTrigger");
        const previewStage = previewBox ? previewBox.querySelector(".preview-stage") : null;
        const image = document.getElementById("mainImage");
        if (!previewBox || !previewStage || !image) return;

        const zoomScale = 2;
        let zoomed = false;
        let dragging = false;
        let dragMoved = false;
        let offsetX = 0;
        let offsetY = 0;
        let startX = 0;
        let startY = 0;
        let startOffsetX = 0;
        let startOffsetY = 0;

        applyTransform(1, 0, 0);

        previewBox.addEventListener("mousemove", function (event) {
            if (zoomed || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;

            const rect = previewStage.getBoundingClientRect();
            const x = ((event.clientX - rect.left) / rect.width) * 100;
            const y = ((event.clientY - rect.top) / rect.height) * 100;
            image.style.transformOrigin = `${x}% ${y}%`;
            image.style.transform = "translate3d(0, 0, 0) scale(1.08)";
        });

        previewBox.addEventListener("mouseleave", function () {
            if (zoomed) return;
            image.style.transformOrigin = "center center";
            image.style.transform = "translate3d(0, 0, 0) scale(1)";
        });

        previewStage.addEventListener("pointerdown", function (event) {
            if (!zoomed) return;

            dragging = true;
            dragMoved = false;
            startX = event.clientX;
            startY = event.clientY;
            startOffsetX = offsetX;
            startOffsetY = offsetY;
            previewBox.classList.add("is-dragging");
            previewStage.setPointerCapture(event.pointerId);
            event.preventDefault();
        });

        previewStage.addEventListener("pointermove", function (event) {
            if (dragging && zoomed) {
                const rect = previewStage.getBoundingClientRect();
                const nextX = startOffsetX + (event.clientX - startX);
                const nextY = startOffsetY + (event.clientY - startY);
                const clamped = clampOffsets(nextX, nextY, rect, zoomScale);

                offsetX = clamped.x;
                offsetY = clamped.y;
                dragMoved = true;
                applyTransform(zoomScale, offsetX, offsetY);
                return;
            }

            if (zoomed) {
                return;
            }

            if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;

            const rect = previewStage.getBoundingClientRect();
            const x = ((event.clientX - rect.left) / rect.width) * 100;
            const y = ((event.clientY - rect.top) / rect.height) * 100;
            image.style.transformOrigin = `${x}% ${y}%`;
            image.style.transform = "translate3d(0, 0, 0) scale(1.08)";
        });

        previewStage.addEventListener("pointerup", function (event) {
            if (dragging) {
                dragging = false;
                previewBox.classList.remove("is-dragging");
                if (previewStage.hasPointerCapture(event.pointerId)) {
                    previewStage.releasePointerCapture(event.pointerId);
                }
            }
        });

        previewStage.addEventListener("pointercancel", function (event) {
            if (dragging) {
                dragging = false;
                previewBox.classList.remove("is-dragging");
                if (previewStage.hasPointerCapture(event.pointerId)) {
                    previewStage.releasePointerCapture(event.pointerId);
                }
            }
        });

        previewBox.addEventListener("click", function (event) {
            if (dragMoved) {
                dragMoved = false;
                event.preventDefault();
                return;
            }

            zoomed = !zoomed;
            previewBox.classList.toggle("is-zoomed", zoomed);
            image.style.transformOrigin = "center center";

            if (!zoomed) {
                offsetX = 0;
                offsetY = 0;
                applyTransform(1, 0, 0);
                return;
            }

            applyTransform(zoomScale, offsetX, offsetY);
        });

        function applyTransform(scale, x, y) {
            image.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
        }

        function clampOffsets(x, y, rect, scale) {
            const maxX = Math.max(0, ((scale - 1) * rect.width) / 2);
            const maxY = Math.max(0, ((scale - 1) * rect.height) / 2);

            return {
                x: Math.min(maxX, Math.max(-maxX, x)),
                y: Math.min(maxY, Math.max(-maxY, y))
            };
        }
    }

    function initLightbox() {
        const lightbox = document.getElementById("productLightbox");
        const closeButton = document.getElementById("lightboxClose");

        if (!lightbox || !closeButton) return;

        closeButton.addEventListener("click", closeLightbox);
        lightbox.addEventListener("click", function (event) {
            if (event.target === lightbox) {
                closeLightbox();
            }
        });

        document.addEventListener("keydown", function (event) {
            if (event.key === "Escape" && !lightbox.hidden) {
                closeLightbox();
            }
        });

        function closeLightbox() {
            lightbox.hidden = true;
            document.body.style.overflow = "";
        }
    }

    function initCustomDesignButton() {
        const button = document.getElementById("customDesignBtn");
        if (!button) return;

        button.addEventListener("click", function () {
            alert("Custom design requests can be connected here next.");
        });
    }

    function initShareButton() {
        const button = document.getElementById("shareBtn");
        if (!button) return;

        button.addEventListener("click", async function () {
            const shareContext = getShareContext();
            const shareData = {
                title: shareContext.title,
                text: shareContext.text,
                url: shareContext.url
            };

            if (navigator.share && (!navigator.canShare || navigator.canShare(shareData))) {
                try {
                    await navigator.share(shareData);
                    return;
                } catch (error) {
                    if (error && error.name === "AbortError") return;
                }
            }

            const copied = await copyProductLink(shareContext.url);
            if (copied) {
                showShareToast("Product link copied successfully");
            }
        });
    }

    function getShareContext() {
        const product = window.AjArtivoCurrentProduct || currentDesign || {};
        const title = cleanText(window.AjArtivoCurrentProductTitle)
            || cleanText(product.title || product.name || product.product_name)
            || cleanText(document.getElementById("productTitle")?.textContent)
            || "AJartivo Design";
        const name = cleanText(product.name || product.product_name);
        const url = cleanText(window.AjArtivoCurrentProductUrl) || stripUrlHash(window.location.href);

        return {
            title: title,
            text: name && name !== title ? `${title} - ${name} on AJartivo` : `${title} on AJartivo`,
            url: url
        };
    }

    async function copyProductLink(text) {
        const payload = String(text || "").trim();
        if (!payload) {
            return false;
        }

        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            try {
                await navigator.clipboard.writeText(payload);
                return true;
            } catch (_error) {}
        }

        const fallbackTextarea = document.createElement("textarea");
        fallbackTextarea.value = payload;
        fallbackTextarea.setAttribute("readonly", "readonly");
        fallbackTextarea.style.position = "fixed";
        fallbackTextarea.style.opacity = "0";
        fallbackTextarea.style.left = "-9999px";
        document.body.appendChild(fallbackTextarea);
        fallbackTextarea.select();
        fallbackTextarea.setSelectionRange(0, fallbackTextarea.value.length);

        let copied = false;
        try {
            copied = document.execCommand("copy");
        } catch (_error) {
            copied = false;
        }

        fallbackTextarea.remove();
        return copied;
    }

    function showShareToast(message) {
        const text = cleanText(message) || "Product link copied successfully";
        const existingToast = document.getElementById("ajartivoShareToast");
        if (existingToast) {
            existingToast.remove();
        }

        if (shareToastTimerId) {
            window.clearTimeout(shareToastTimerId);
            shareToastTimerId = 0;
        }

        const toast = document.createElement("div");
        toast.id = "ajartivoShareToast";
        toast.className = "ajartivo-toast";
        toast.setAttribute("role", "status");
        toast.setAttribute("aria-live", "polite");
        toast.textContent = text;
        document.body.appendChild(toast);

        window.requestAnimationFrame(function () {
            toast.classList.add("is-visible");
        });

        shareToastTimerId = window.setTimeout(function () {
            toast.classList.remove("is-visible");
            shareToastTimerId = window.setTimeout(function () {
                if (toast.parentNode) {
                    toast.parentNode.removeChild(toast);
                }
                if (shareToastTimerId) {
                    window.clearTimeout(shareToastTimerId);
                    shareToastTimerId = 0;
                }
            }, 220);
        }, 2200);
    }

    function syncPreviewHint() {
        const previewHint = document.querySelector(".preview-hint");
        const zoomPill = document.querySelector(".product-zoom-pill");
        const hasDesktopHover = window.matchMedia("(hover: hover) and (pointer: fine)").matches;

        if (previewHint) {
            previewHint.textContent = hasDesktopHover ? "Click to zoom, drag to explore" : "Tap to zoom, drag to explore";
        }

        if (zoomPill) {
            zoomPill.textContent = hasDesktopHover ? "2x zoom with drag inside frame" : "Tap zoom with drag inside frame";
        }
    }

    function isFreeDesign(product) {
        const item = services.normalizeDesign(product);
        return item.is_free === true || (item.is_paid !== true && Number(item.price || 0) <= 0);
    }

    function hasDownloadAccess(product) {
        const item = services.normalizeDesign(product);
        return item.has_access === true || item.isPurchased === true || item.is_purchased === true;
    }

    function resolveActionButtonState(product) {
        const signedIn = Boolean(getCurrentUserEmail());

        if (hasDownloadAccess(product)) {
            return {
                mode: "download",
                idleText: "Download",
                busyText: "Processing..."
            };
        }

        if (signedIn && isFreeDesign(product)) {
            return {
                mode: "download",
                idleText: "Download",
                busyText: "Processing..."
            };
        }

        if (!signedIn) {
            return {
                mode: "login-download",
                idleText: "Login to Download",
                busyText: "Processing..."
            };
        }

        return {
            mode: "buy-now",
            idleText: "Buy Now",
            busyText: "Processing..."
        };
    }

    function getCurrentUserSession() {
        const session = services.getSession ? services.getSession() : null;
        if (!session || !cleanText(session.email)) {
            return null;
        }

        return session;
    }

    function getCurrentUserEmail() {
        const session = getCurrentUserSession();
        return cleanText(session && session.email).toLowerCase();
    }

    function setText(id, value) {
        const element = document.getElementById(id);
        if (element) {
            element.textContent = value;
        }
    }

    function escapeHtml(value) {
        return String(value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function isUuid(value) {
        return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(cleanText(value));
    }

    function cleanText(value) {
        return String(value || "").trim();
    }

    function formatAccessLimit(value, unlimitedLabel, suffix) {
        const numericValue = Number(value);
        if (!Number.isFinite(numericValue) || numericValue < 0) {
            return cleanText(unlimitedLabel) || "Unlimited";
        }

        return `${numericValue} ${cleanText(suffix) || "left"}`;
    }

    function shortenText(value, limit) {
        const text = cleanText(value).replace(/\s+/g, " ");
        if (!text || text.length <= limit) {
            return text;
        }

        return `${text.slice(0, Math.max(0, limit - 3)).trim()}...`;
    }
})();






