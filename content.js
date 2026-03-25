let isRunning = false;
let unfollowCount = 0;
let skipMutualGlobal = true;

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "start") {
        if (isRunning) return;
        isRunning = true;
        unfollowCount = 0;
        skipMutualGlobal = request.skipMutual;

        // 前回のバグや途中で止まった際のマークを全消去してリセットする
        document.querySelectorAll('[data-ext-clicked="true"]').forEach(el => {
            try { el.removeAttribute('data-ext-clicked'); } catch (e) { }
        });

        startUnfollowing(request.interval * 1000);
        sendResponse({ status: "started" });
    } else if (request.action === "stop") {
        isRunning = false;
        sendResponse({ status: "stopped" });
    }
    return true;
});

function simulateClick(el) {
    if (!el) return;
    try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { }

    // ネイティブクリックを優先
    try { el.click(); } catch (e) { }

    // React対応のためにより深くネイティブなクリックをシミュレート
    setTimeout(() => {
        try {
            el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, view: window }));
            el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
            el.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, cancelable: true, view: window }));
            el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
            el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
        } catch (e) { }
    }, 100);
}

async function startUnfollowing(intervalMs) {
    while (isRunning) {
        // 全体のDOM要素を深い（一番内側の子要素）順に検索
        const allElements = Array.from(document.querySelectorAll('*')).reverse();

        // 制限警告（操作が早すぎます等）が出ていないかチェック
        const rateLimitWarning = allElements.find(el => {
            if (el.offsetHeight === 0) return false;
            const t = el.textContent.trim();
            // TikTokの制限メッセージによくあるフレーズ
            return (t.includes('早すぎます') || t.includes('too fast') || t.includes('しばらくしてから') || t.includes('try again later')) && t.length < 50;
        });

        if (rateLimitWarning) {
            // OKボタンなどを探して閉じる
            const okBtn = allElements.find(el => {
                const text = el.textContent.trim().toUpperCase();
                return (text === 'OK' || text === '確認' || text === '了解') && el.offsetHeight > 0;
            });
            if (okBtn) {
                const b = okBtn.closest('button, [role="button"], a') || okBtn;
                simulateClick(b);
            }

            chrome.runtime.sendMessage({
                action: "status_update",
                message: "制限(操作が早すぎます)を検知。5分(300秒)待機します..."
            });

            // 5分(300秒)待つループ（途中でisRunningがfalseになったら抜ける）
            for (let i = 0; i < 300; i++) {
                if (!isRunning) return;
                if (i % 5 === 0) {
                    chrome.runtime.sendMessage({
                        action: "status_update",
                        message: `制限のため待機中... 残りあと約 ${300 - i}秒`
                    });
                }
                await new Promise(r => setTimeout(r, 1000));
            }
            continue; // 待機が終わったらループの最初から再開
        }

        // 先に確認モーダル（フォロー解除の最終確認）を探す
        let confirmTargetBtn = null;
        allElements.find(el => {
            if (el.offsetHeight === 0) return false;
            // ヘッダーや見出し要素の中にあるものは弾く
            if (el.closest('h1, h2, h3, h4, h5, h6, header')) return false;

            const t = el.textContent.trim();
            // 親コンテナなどを避けるため短いテキストのみ対象。
            if ((t.includes('解除') || t.includes('Unfollow')) && t.length < 15 && !t.includes('キャンセル')) {
                confirmTargetBtn = el;
                return true;
            }
            return false;
        });

        if (confirmTargetBtn) {
            simulateClick(confirmTargetBtn);
            try { confirmTargetBtn.setAttribute('data-ext-clicked', 'true'); } catch (e) { }

            chrome.runtime.sendMessage({
                action: "status_update",
                message: "確認画面で解除を選択しました..."
            });
            await new Promise(r => setTimeout(r, 1500));
            continue;
        }

        // フォロー中ボタンを探す
        let followingTargetBtn = null;
        allElements.find(el => {
            if (el.offsetHeight === 0) return false;
            // 短時間に何度も同じボタンを押さないように、既に処理した要素（またはその親・子孫）は除外
            if (el.closest('[data-ext-clicked="true"]') || (el.querySelector && el.querySelector('[data-ext-clicked="true"]'))) return false;
            // ヘッダーや見出し要素の中にあるものは弾く
            if (el.closest('h1, h2, h3, h4, h5, h6, header')) return false;

            const text = (el.textContent || '').trim();
            const aria = (el.getAttribute('aria-label') || '').trim();

            // includes() で寛容に見つける（隠し文字対策）
            if (text.includes('フォローバック') || aria.includes('フォローバック') ||
                text.includes('Follow back') || aria.includes('Follow back')) {
                return false;
            }

            const isFollowing = text.includes('フォロー中') || aria.includes('フォロー中') ||
                text.includes('Following') || aria.includes('Following');
            const isMutual = text.includes('相互フォロー') || aria.includes('相互フォロー') ||
                text.includes('Friends') || aria.includes('Friends');

            let match = false;
            if (skipMutualGlobal) match = isFollowing && !isMutual;
            else match = isFollowing || isMutual;

            if (match) {
                // 最も内側の要素自体をクリック対象とする（buttonタグなどがなくても強引にクリックする）
                followingTargetBtn = el;
                return true;
            }
            return false;
        });

        if (!followingTargetBtn) {
            // 初回で見つからない場合、そもそも「フォロー欄」が開かれていない可能性をチェックする
            if (unfollowCount === 0) {
                // 画面上にボタンらしい要素があるか探す（見出しの文字等は弾く）
                const hasAnyList = Array.from(document.querySelectorAll('button, [role="button"], a')).some(btn => {
                    const t = (btn.textContent || '').trim();
                    const aria = (btn.getAttribute('aria-label') || '').trim();
                    const v = t || aria;
                    return v.includes('フォロー中') || v.includes('相互フォロー') || v.includes('フォローバック') ||
                        v.includes('Following') || v.includes('Friends') || v.includes('Follow back');
                });

                if (!hasAnyList) {
                    alert('【エラー】 フォロー欄が開かれていません！\n\nプロフィール画面から「フォロー中」をクリックしてリストを表示させてから実行してください。');
                    chrome.runtime.sendMessage({
                        action: "finished",
                        count: 0
                    });
                    isRunning = false;
                    return; // ループを終了
                }
            }

            // モーダル内のスクロール対応
            const scrollableDivs = allElements.filter(el => {
                try {
                    const style = window.getComputedStyle(el);
                    return (style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight;
                } catch (e) { return false; }
            });

            if (scrollableDivs.length > 0) {
                // 最も内側のスクロール可能な要素を下へスクロール
                scrollableDivs[0].scrollBy(0, 800);
            } else {
                window.scrollBy(0, 800);
            }

            chrome.runtime.sendMessage({
                action: "status_update",
                message: `次を読み込み中... (${unfollowCount}件完了)`
            });

            await new Promise(r => setTimeout(r, 2000));
            continue;
        }

        // 解除ボタンをクリック
        simulateClick(followingTargetBtn);

        // 対象のボタン単体にのみマークを付ける
        try { followingTargetBtn.setAttribute('data-ext-clicked', 'true'); } catch (e) { }

        unfollowCount++;

        chrome.runtime.sendMessage({
            action: "status_update",
            message: `${unfollowCount}件のフォロー解除を実行しました...`
        });

        // 指定された時間待機
        await new Promise(r => setTimeout(r, intervalMs));
    }
}
