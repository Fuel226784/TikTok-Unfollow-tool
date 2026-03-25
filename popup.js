document.addEventListener('DOMContentLoaded', () => {
    const startBtn = document.getElementById('startBtn');
    const stopBtn = document.getElementById('stopBtn');
    const intervalInput = document.getElementById('interval');
    const statusDiv = document.getElementById('status');

    startBtn.addEventListener('click', async () => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab.url.includes("tiktok.com")) {
            statusDiv.textContent = "エラー: TikTokのページを開いてください";
            statusDiv.style.color = "red";
            return;
        }

        const interval = parseFloat(intervalInput.value) || 2;
        const skipMutual = document.getElementById('skipMutual').checked;
        chrome.tabs.sendMessage(tab.id, { action: "start", interval: interval, skipMutual: skipMutual }, (response) => {
            if (chrome.runtime.lastError) {
                statusDiv.textContent = "エラー: ページをリロードしてください";
                statusDiv.style.color = "red";
            } else {
                startBtn.disabled = true;
                stopBtn.disabled = false;
                statusDiv.textContent = "処理中...";
                statusDiv.style.color = "blue";
            }
        });
    });

    stopBtn.addEventListener('click', async () => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        chrome.tabs.sendMessage(tab.id, { action: "stop" });

        startBtn.disabled = false;
        stopBtn.disabled = true;
        statusDiv.textContent = "停止しました";
        statusDiv.style.color = "#333";
    });

    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
        if (request.action === "status_update") {
            statusDiv.textContent = request.message;
        } else if (request.action === "finished") {
            startBtn.disabled = false;
            stopBtn.disabled = true;
            statusDiv.textContent = `完了: ${request.count}件のフォローを解除しました`;
            statusDiv.style.color = "green";
        }
    });
});
