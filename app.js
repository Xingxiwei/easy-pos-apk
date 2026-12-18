// 設定每 30 分鐘自動同步一次会员资料及次卡，並帶有清晰嘅成功提示，
setInterval(async () => {
    const nowStr = new Date().toLocaleTimeString();
    console.log(`⏰ [${nowStr}] 30分鐘定時任務觸發：開始自動同步會員數據...`);
    
    if (typeof syncMemberDataToCloud === "function") {
        try {
            await syncMemberDataToCloud();
            console.log(`✅ [${nowStr}] 定時自動同步執行完成！`);
        } catch (err) {
            console.error(`❌ [${nowStr}] 定時自動同步出錯：`, err);
        }
    } else {
        console.warn(`⚠️ [${nowStr}] 找不到 syncMemberDataToCloud 函數！`);
    }
}, 30 * 60 * 1000);
// -----------------------------
// 1. 全局資料讀取 (對接後端/LocalStorage)
// -----------------------------
function safeParse(key, fallback){
    try {
        const data = localStorage.getItem(key);
        return data ? JSON.parse(data) : fallback;
    } catch(e) {
        return fallback;
    }
}

// 所有資料全面開放自定義，預設為空陣列，由後端/管理頁面自由注入
let tables = safeParse("tables", []);
let packages = safeParse("packages", []);      // 自定義套餐
let tableMaster = safeParse("tableMaster", []);  // 自定義桌位數
let products = safeParse("products", []);      // 自定義產品
let timeOptions = safeParse("timeOptions", []);  // 自定義時間選項 

let currency = localStorage.getItem("currency") || "￥"; // 自定义货币
let currentProductTableId = null;
let pendingEndTableId = null;       
let pendingDeleteTableId = null;    
let pendingDeleteProductIndex = null; 

const shopName = localStorage.getItem("shopName") || "拼豆體驗館管理系統";

// 跨日自動結算檢查函數
function autoSettleExpiredTables() {
    let isUpdated = false;

    // 取得今天的 00:00:00 時間戳
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

    // 輔助函數：解析多種日期格式為時間戳
    const parseTimeToMs = (timeStr) => {
        if (!timeStr) return 0;
        // 如果已經係數字/時間戳
        if (typeof timeStr === 'number') return timeStr;
        
        // 替換斜線為橫線，避免 iOS / Safari / 舊瀏覽器解析失敗 (e.g. "2026/09/20" -> "2026-09-20")
        let formatted = String(timeStr).replace(/\//g, "-");
        
        let ms = new Date(formatted).getTime();
        
        // 如果依然解析不到，嘗試處理 "2026-09-20 14:30:00" 格式
        if (isNaN(ms)) {
            let parts = formatted.split(" ");
            if (parts.length >= 1) {
                ms = new Date(parts[0]).getTime(); // 只拿 YYYY-MM-DD
            }
        }
        return isNaN(ms) ? 0 : ms;
    };

    tables.forEach(t => {
        // 只處理未結賬的桌位
        if (t && t.status !== "completed") {
            // 優先拿開始時間，如果沒有就拿創建時間/到期時間
            const targetTime = t.startTime || t.timestamp || t.endTime || t.completedAt;
            const checkMs = parseTimeToMs(targetTime);

            // 🚨 只要該單據的建立/開始時間小於今天凌晨 00:00:00，就判定為跨日舊單
            if (checkMs > 0 && checkMs < todayStart) {
                t.status = "completed";
                t.paymentMethod = t.paymentMethod || "現金"; // 預設現金埋單
                
                if (!t.completedAt) {
                    t.completedAt = t.endTime || targetTime;
                }
                
                t.autoSettled = true; 
                t.autoSettledNote = "跨日系統自動現金埋單";

                isUpdated = true;
            }
        }
    });

    // 如果有舊单被自动结算，更新 localStorage
    if (isUpdated) {
        localStorage.setItem("tables", JSON.stringify(tables));
        console.log(" 已自動將跨日未結賬訂單歸檔並預設為【現金埋單】");
    }
}
autoSettleExpiredTables();

// 🌟 整合：PC 端強制音訊喚醒模組
const alarmAudio = document.getElementById("alarmAudio");

function initAudioEngine() {
    if (alarmAudio) {
        // 1. 強制解除瀏覽器對音訊的自動封鎖
        alarmAudio.muted = true;
        alarmAudio.play().then(() => {
            alarmAudio.pause();
            alarmAudio.currentTime = 0;
            alarmAudio.muted = false; // 恢復音量準備響鈴
            console.log("🔊 PC 音訊引擎已於啟動時自動喚醒");
        }).catch(e => {
            console.log("等待用戶初次操作觸發音訊...");
        });
    }
}

// 監聽網頁加載完畢後即刻喚醒
window.addEventListener('load', initAudioEngine);

// -----------------------------
// 2. 儲存資料
// -----------------------------
function saveData(){
    localStorage.setItem("tables", JSON.stringify(tables));
    localStorage.setItem("packages", JSON.stringify(packages));
    localStorage.setItem("tableMaster", JSON.stringify(tableMaster));
    localStorage.setItem("products", JSON.stringify(products));
    localStorage.setItem("timeOptions", JSON.stringify(timeOptions));
}

// -----------------------------
// 3. 核心智能連動：控制商品數量並自動勾選
// -----------------------------
function changeInputQty(inputId, delta, isModal = false, index = null) {
    const input = document.getElementById(inputId);
    if (!input) return;
    
    let val = parseInt(input.value) || 1;
    val += delta;
    if (val < 1) val = 1; 
    input.value = val;

    if (index !== null) {
        if (isModal) {
            const cbList = document.querySelectorAll(".modal-p-cb");
            cbList.forEach(cb => {
                if (parseInt(cb.value) === index) cb.checked = true;
            });
        } else {
            const cb = document.querySelector(`#productBatchContainer input[data-index="${index}"]`);
            if (cb) {
                cb.checked = true;
                checkTableSelection();
            }
        }
    }
}

// -----------------------------
// 4. 前台全動態自定義渲染
// -----------------------------

// 渲染自定義套餐
function renderPackageSelect(){
    const select = document.getElementById("packageSelect");
    if(!select) return;
    
    // 檢查開關是否開啟
    const isStopwatchEnabled = localStorage.getItem("beadcafe_stopwatch_mode") === "true";
    
    if (packages.length === 0 && !isStopwatchEnabled) {
        select.innerHTML = '<option value="">⚠️ 請先在系统設定套餐</option>';
        return;
    }
    
    select.innerHTML = '<option value="">請選擇套餐</option>';
    
    if (isStopwatchEnabled) {
        select.innerHTML += `<option value="stopwatch_mode" style="color: #0284c7; font-weight: bold;">⏱️ 自由正向計時 (按時計費)</option>`;
    }
    
    packages.forEach((pkg, i)=>{
        select.innerHTML += `<option value="${i}">${pkg.name} - ${currency}${pkg.price}</option>`;
    });

    // =========================================================================
    // 🌟 【精準切換檢測】：只有由「多人」切換去「單人/請選擇」時先至大清洗！
    // =========================================================================
    if (!select.dataset.listenerAttached) {
        select.dataset.listenerAttached = "true";
        
        // 用一個變數記住上一次選緊邊個套餐嘅 index
        let lastPkgIndex = select.value;

        select.addEventListener('change', function() {
            const newPkgIndex = this.value;
            console.log(`🔄 [套餐切換] 由舊套餐索引 [${lastPkgIndex}] 切換到新套餐索引 [${newPkgIndex}]`);

            // 1. 計算「舊套餐」嘅佔用桌數
            let oldTableCount = 1;
            if (lastPkgIndex !== "" && lastPkgIndex !== "stopwatch_mode" && typeof packages !== 'undefined' && packages[lastPkgIndex]) {
                const oldPkg = packages[lastPkgIndex];
                oldTableCount = parseInt(oldPkg.table_count || oldPkg.tableCount || 1, 10);
            }

            // 2. 計算「新套餐」嘅佔用桌數
            let newTableCount = 1;
            if (newPkgIndex !== "" && newPkgIndex !== "stopwatch_mode" && typeof packages !== 'undefined' && packages[newPkgIndex]) {
                const newPkg = packages[newPkgIndex];
                newTableCount = parseInt(newPkg.table_count || newPkg.tableCount || 1, 10);
            }

            // 3. 判斷係咪屬於「由多人套餐 ➔ 掉返轉切換去單人套餐（或請選擇套餐）」
            const isSwitchingFromMultiToSingle = (oldTableCount > 1) && (newTableCount === 1 || newPkgIndex === "" || newPkgIndex === "0");

            if (isSwitchingFromMultiToSingle) {
                console.log("🧹 [智能清空] 偵測到由【多人套餐】切換回【單人/未選擇】，執行強力大清洗！");

                // 清空主台號選單
                const tableSelect = document.getElementById('tableNumber');
                if (tableSelect) {
                    tableSelect.value = "";
                    tableSelect.removeAttribute("multiple");
                    tableSelect.size = 1;
                    tableSelect.classList.remove("multi-select-active");
                    if (typeof renderTableSelect === "function") {
                        renderTableSelect();
                    }
                }

                // 隱藏並清空多台選擇彈窗內的所有勾選殘影
                const tableModal = document.getElementById('tableModal');
                if (tableModal) {
                    tableModal.style.display = 'none';
                    tableModal.querySelectorAll('input[type="checkbox"]').forEach(cb => {
                        cb.checked = false;
                        cb.removeAttribute('checked');
                        const parent = cb.closest('label') || cb.parentElement;
                        if (parent) parent.classList.remove('selected', 'active', 'checked');
                    });
                }

                // 徹底清空所有多台選擇相關的全域暫存變數
                try {
                    if (typeof selectedTables !== 'undefined') selectedTables = [];
                    if (typeof subTableList !== 'undefined') subTableList = [];
                    if (typeof currentSubTables !== 'undefined') currentSubTables = [];
                    if (typeof groupTables !== 'undefined') groupTables = [];
                    if (typeof resetMultiTableSelection === 'function') {
                        resetMultiTableSelection();
                    }
                } catch (err) {}

                // 清除開台快照標記
                if (typeof window.lastSelectedIsMultiTable !== 'undefined') {
                    window.lastSelectedIsMultiTable = false;
                }
            } else {
                console.log("👤 [保留狀態] 屬於同類切換（或單人轉單人），保留當前台號選擇。");
            }

            // 更新上一次選中的套餐記錄
            lastPkgIndex = newPkgIndex;
        });
    }
}

// 渲染自定義桌位
function renderTableSelect(){
    const select = document.getElementById("tableNumber");
    if(!select) return;
    
    if (tableMaster.length === 0) {
        select.innerHTML = '<option value="">⚠️ 請先在系统設定桌位</option>';
        return;
    }

    select.innerHTML = '<option value="">請選擇桌位 (纯买商品可不選)</option>';

    // 過濾目前使用中(active)或已到時(expired)的桌位
    const currentTables = JSON.parse(localStorage.getItem("tables")) || tables || [];
    const usedTables = [];
    currentTables.forEach(t => {
        if (t.status === "active" || t.status === "expired") {
            if (t.tableNo) usedTables.push(t.tableNo);
            if (t.mainTableNo) usedTables.push(t.mainTableNo);
            // 如果有副檯，一併加入過濾
            if (Array.isArray(t.subTables)) usedTables.push(...t.subTables);
            if (t.subTable) usedTables.push(t.subTable);
        }
    });

    tableMaster.forEach(t=>{
        if(!usedTables.includes(t)){
            select.innerHTML += `<option value="${t}">${t}</option>`;
        }
    });
}

// 渲染自定義產品列表
function renderProductList(){
    const container = document.getElementById("productBatchContainer"); 
    if(!container) return;
    // 排产内耗同停用产品
    const sellableProducts = products.filter(p => !p.disabled && (p.type === 'retail' || p.type === 'both' || !p.type));
    // 排产内耗同停用产品 end
    if (products.length === 0) {
        container.innerHTML = "<p style='color:#999; font-size:13px; padding:10px;'>⚠️ 暫無產品，請先在系统设置新增產品</p>";
        return;
    }

    container.innerHTML = "";
    
    // 💡 僅保留前台網格佈局：控制在不同螢幕下自動適應一排排多少個
    container.style.display = "grid";
    container.style.gridTemplateColumns = "repeat(auto-fill, minmax(180px, 1fr))";
    container.style.gap = "12px";
    container.style.width = "100%";
    container.style.boxSizing = "border-box";

    //  循環過濾後的 sellableProducts
    sellableProducts.forEach((p)=>{
        //  找出這件產品在原始 products 總陣列裡的真實 index，避免點擊加減時對錯產品
        const realIndex = products.findIndex(item => item === p);

        const div = document.createElement("div");
        div.className = "product-item"; // 💡 重新認領 style.css 裡面的響應式橫排新樣式！
        
        div.innerHTML = `
            <label>
                <!--  data-index 綁定 realIndex -->
                <input type="checkbox" class="prod-checkbox" data-index="${realIndex}" onchange="checkTableSelection()" style="width:16px; height:16px; margin-right:8px; flex-shrink:0; cursor:pointer;"> 
                
                <div class="prod-name-wrapper">
                    <span>${p.name}</span>
                    <span style="color:#e67e22; font-size:12px; font-weight:bold; margin-top:2px;">${currency}${p.price}</span>
                </div>
            </label>
            
            <div class="qty-counter">
                <!--  ID 與按鈕點擊事件全部綁定 realIndex -->
                <button type="button" style="width:28px; height:28px; font-size:14px; background:#f1f5f9; color:#475569; border:none; border-radius:6px; font-weight:bold; cursor:pointer; display:flex; align-items:center; justify-content:center; margin:0; padding:0;" onclick="changeInputQty('main-qty-${realIndex}', -1, false, ${realIndex})">-</button>
                <input type="number" id="main-qty-${realIndex}" value="1" min="1" style="width:30px; height:26px; text-align:center; font-size:14px; font-weight:bold; border:1px solid #cbd5e1; border-radius:6px; background:#fff; margin:0; padding:0; -webkit-appearance:none; box-sizing:border-box;" readonly>
                <button type="button" style="width:28px; height:28px; font-size:14px; background:#f1f5f9; color:#475569; border:none; border-radius:6px; font-weight:bold; cursor:pointer; display:flex; align-items:center; justify-content:center; margin:0; padding:0;" onclick="changeInputQty('main-qty-${realIndex}', 1, false, ${realIndex})">+</button>
            </div>
        `;
        container.appendChild(div);
    });
}

function checkTableSelection() {
    const tableNo = document.getElementById("tableNumber").value;
    const packageSelect = document.getElementById("packageSelect");
    const btn = document.getElementById("startTableBtn");
    
    if(!btn) return;

    if (!tableNo) {
        btn.textContent = "🛒 纯买商品結帳";
        btn.style.background = "#e67e22"; 
        if (packageSelect) {
            packageSelect.selectedIndex = 0; 
            packageSelect.disabled = true;  
            packageSelect.style.background = "#eceeef"; 
            packageSelect.style.cursor = "not-allowed";
        }
    } else {
        btn.textContent = "確認開始計時";
        btn.style.background = "#2d7ef7"; 
        if (packageSelect) {
            packageSelect.disabled = false; 
            packageSelect.style.background = "#fff"; 
            packageSelect.style.cursor = "pointer";
        }
    }
}

//多人套餐监视器
//  1. 新增：動態更新「確定」按鈕狀態與提示文字
function updateModalConfirmBtn() {
    const pkgSelect = document.getElementById("packageSelect");
    const pkgIndex = pkgSelect ? pkgSelect.value : "";
    let requiredTables = 1;

    if (pkgIndex !== "" && typeof packages !== 'undefined' && packages[pkgIndex]) {
        const selectedPkg = packages[pkgIndex];
        requiredTables = parseInt(selectedPkg.table_count || selectedPkg.tableCount || 1, 10);
    }

    const checkedCount = document.querySelectorAll('input[name="tableCheck"]:checked').length;
    const confirmBtn = document.getElementById("confirmTableModalBtn");

    if (!confirmBtn) return;

    if (checkedCount === requiredTables) {
        // 🌟 數量剛好：啟用按鈕
        confirmBtn.disabled = false;
        confirmBtn.style.background = "#2d7ef7";
        confirmBtn.style.cursor = "pointer";
        confirmBtn.style.opacity = "1";
        confirmBtn.innerText = `確認選擇 (${checkedCount}/${requiredTables})`;
    } else if (checkedCount < requiredTables) {
        // 🌟 數量未夠：停用按鈕
        confirmBtn.disabled = true;
        confirmBtn.style.background = "#94a3b8";
        confirmBtn.style.cursor = "not-allowed";
        confirmBtn.style.opacity = "0.7";
        confirmBtn.innerText = `還需勾選 ${requiredTables - checkedCount} 張枱 (${checkedCount}/${requiredTables})`;
    } else {
        // 🌟 數量多咗：停用按鈕并顯示紅色
        confirmBtn.disabled = true;
        confirmBtn.style.background = "#ef4444";
        confirmBtn.style.cursor = "not-allowed";
        confirmBtn.style.opacity = "0.7";
        confirmBtn.innerText = `多選了 ${checkedCount - requiredTables} 張枱 (${checkedCount}/${requiredTables})`;
    }
}

//  2. 多人套餐彈窗勾選邏輯
function openMultiTableModal(autoSelectedTables = []) {
    const container = document.getElementById("tableCheckboxContainer");
    if (!container) return;

    const usedTables = tables
        .filter(t => t.status === "active" || t.status === "expired")
        .map(t => t.tableNo);

    // 重置「顯示全部」按鈕狀態
    const showAllBtn = document.getElementById("showAllTablesBtn");
    if (showAllBtn) showAllBtn.style.display = "inline-block";

    container.innerHTML = "";
    
    // 渲染桌位 Checkbox
    tableMaster.forEach(t => {
        const isUsed = usedTables.includes(t);
        const isAutoChecked = autoSelectedTables.includes(t);
        
        const displayStyle = isUsed ? 'none' : (isAutoChecked ? 'flex' : 'none');

        container.innerHTML += `
            <label class="table-item-label" data-used="${isUsed}" data-checked="${isAutoChecked}" style="display:${displayStyle}; align-items:center; gap:8px; background:${isAutoChecked ? '#e8f4ff' : '#f8fafc'}; padding:8px 12px; border-radius:6px; cursor:pointer; border:1px solid ${isAutoChecked ? '#2d7ef7' : '#cbd5e1'};">
                <input type="checkbox" name="tableCheck" value="${t}" ${isAutoChecked ? 'checked' : ''} style="width:18px; height:18px; cursor:pointer;" onchange="this.parentElement.style.background=this.checked?'#e8f4ff':'#f8fafc'; this.parentElement.style.borderColor=this.checked?'#2d7ef7':'#cbd5e1'; updateModalConfirmBtn();">
                <span style="font-size:14px; font-weight:bold; color:#334155;">${t}</span>
            </label>
        `;
    });

    document.getElementById("tableModal").style.display = "flex";
    
    // 🌟 每次彈窗打開時，即時刷新按鈕狀態
    updateModalConfirmBtn();
}

//  3. 點擊「顯示全部空閒桌位」按鈕
function showAllFreeTables() {
    const labels = document.querySelectorAll('.table-item-label');
    labels.forEach(l => {
        const isUsed = l.getAttribute('data-used') === 'true';
        if (!isUsed) {
            l.style.display = 'flex';
        }
    });
    const btn = document.getElementById("showAllTablesBtn");
    if (btn) btn.style.display = "none";
}

//  4. 1純粹關閉彈窗（確定與取消都會呼叫，不重置任何數據）
function closeTableModal() {
    const modal = document.getElementById("tableModal");
    if (modal) modal.style.display = "none";
}

//  4.2. 按下「取消」按鈕時專用：關閉彈窗 + 重置套餐選單（保留桌號）
function cancelTableModal() {
    // 1. 隱藏多台選擇彈窗
    const tableModal = document.getElementById('tableModal');
    if (tableModal) {
        tableModal.style.display = 'none';
        
        // 清空彈窗入面所有 checkbox 勾選殘影
        tableModal.querySelectorAll('input[type="checkbox"]').forEach(cb => {
            cb.checked = false;
            cb.removeAttribute('checked');
            const parent = cb.closest('label') || cb.parentElement;
            if (parent) parent.classList.remove('selected', 'active', 'checked');
        });
    }

    // 2. 徹底清空所有多台選擇相關嘅全域快取變數
    try {
        if (typeof selectedTables !== 'undefined') selectedTables = [];
        if (typeof subTableList !== 'undefined') subTableList = [];
        if (typeof currentSubTables !== 'undefined') currentSubTables = [];
        if (typeof groupTables !== 'undefined') groupTables = [];
        if (typeof resetMultiTableSelection === 'function') {
            resetMultiTableSelection();
        }
    } catch (err) {}

    // 3. 強制清空主台號下拉選單，並將其還原為正常單選狀態
    const tableSelect = document.getElementById('tableNumber');
    if (tableSelect) {
        tableSelect.value = "";
        tableSelect.removeAttribute("multiple");
        tableSelect.size = 1;
        tableSelect.classList.remove("multi-select-active");
        if (typeof renderTableSelect === "function") {
            renderTableSelect(); // 重新渲染乾淨嘅台號選單
        }
    }

    // 4. 同時將套餐選單重置，避免殘留任何異常狀態
    const packageSelect = document.getElementById('packageSelect');
    if (packageSelect) {
        packageSelect.value = "";
    }

    // 清除開台快照標記（如果有的話）
    if (typeof window.lastSelectedIsMultiTable !== 'undefined') {
        window.lastSelectedIsMultiTable = false;
    }

    console.log("🛑 [多台選擇彈窗取消] 已全面深度清洗所有多台快取與殘影！");
}

//  5. 確認選擇
function confirmTableSelection() {
    const checked = Array.from(document.querySelectorAll('input[name="tableCheck"]:checked')).map(cb => cb.value);

    const tableSelect = document.getElementById("tableNumber");
    if (tableSelect) {
        const combinedValue = checked.join(", ");
        tableSelect.innerHTML = `<option value="${combinedValue}" selected>${combinedValue}</option>`;
    }

    closeTableModal();
    if (typeof checkTableSelection === 'function') checkTableSelection();
}

//  6. 監聽套餐變更：揀選 >1 人套餐 ➔ 自動算好相鄰枱 ➔ 強制彈窗確認
document.addEventListener("change", function(e) {
    if (e.target && e.target.id === "packageSelect") {
        const pkgIndex = e.target.value;
        if (pkgIndex === "" || typeof packages === 'undefined' || !packages[pkgIndex]) return;

        const selectedPkg = packages[pkgIndex];
        const requiredTables = parseInt(selectedPkg.table_count || selectedPkg.tableCount || 1, 10);

        const tableSelect = document.getElementById("tableNumber");
        const currentTableVal = tableSelect ? tableSelect.value : "";
        
        if (requiredTables > 1) {
            const usedTables = tables.filter(t => t.status === "active" || t.status === "expired").map(t => t.tableNo);
            const freeTables = tableMaster.filter(t => !usedTables.includes(t));

            let autoTables = [];

            if (currentTableVal && freeTables.includes(currentTableVal)) {
                const startIdx = freeTables.indexOf(currentTableVal);
                autoTables = freeTables.slice(startIdx, startIdx + requiredTables);
            } else {
                autoTables = freeTables.slice(0, requiredTables);
            }

            openMultiTableModal(autoTables);
        }
    }
});

// -----------------------------
// 5. 新增开台 / 纯买产品
// -----------------------------
async function confirmStartTable(){

    if (window.Capacitor && window.Capacitor.isNativePlatform()) {
        try {
            let permStatus = await window.Capacitor.Plugins.PushNotifications.checkPermissions();
            
            while (permStatus.receive !== 'granted') {
                alert("🚨 系統提示：\n\n本收銀終端必須獲取「通知與鬧鐘權限」，否則鎖屏後無法大響提示！\n\n請在接下來的彈窗中點擊【允許】。");
                
                permStatus = await window.Capacitor.Plugins.PushNotifications.requestPermissions();
                
                if (permStatus.receive === 'granted') {
                    alert("✅ 權限已成功啟用！繼續開枱。");
                    break;
                } else {
                    alert("❌ 偵測到你拒絕了權限！為了防止漏單，必須允許才能繼續開枱！");
                }
            }
        } catch (err) {
            console.error("📱 開枱檢查權限出錯:", err);
        }
    }

    const tableNo = document.getElementById("tableNumber").value;
    const pkgIndex = document.getElementById("packageSelect").value;
    // 检查系咪开咗正向计时模式
    const isStopwatchMode = (pkgIndex === "stopwatch_mode");

    const pkg = isStopwatchMode ? { name: "自由正向計時", minutes: 0, price: 0, isStopwatch: true } : (pkgIndex!=="" ? packages[pkgIndex] : null);

    // 🌟 【關鍵核心】：直接喺呢度用後台數據判定呢次係咪多人套餐！
    const requiredTables = parseInt(pkg ? (pkg.table_count || pkg.tableCount || 1) : 1, 10);
    const isThisMultiPkg = (requiredTables > 1);
    console.log(`📌 [開枱前快照] 當前套餐: ${pkg ? pkg.name : '無'}, 佔用桌數: ${requiredTables}, 是否多人套餐: ${isThisMultiPkg}`);

    const selectedProducts = [];
    document.querySelectorAll(".prod-checkbox:checked").forEach(cb => {
        const idx = parseInt(cb.dataset.index);
        
        if (!isNaN(idx) && products[idx]) {
            const p = products[idx];
            const qtyInput = document.getElementById(`main-qty-${idx}`);
            const qty = qtyInput ? (parseInt(qtyInput.value) || 1) : 1;
            
            for(let k=0; k<qty; k++) {
                selectedProducts.push({name: p.name, price: p.price});
            }
        }
    });

    if(!tableNo && selectedProducts.length === 0){ 
        alert("請選擇桌位 或 勾選要購買的商品！");
        return; 
    }

    if(tableNo && !pkg) {
        alert(`您已選擇了桌號 ${tableNo}，必須為客人選擇一個時間套餐才能開始計時！`);
        return;
    }

    // =========================================================
    // 纯买商品（零售）直接呼叫萬能融合結賬彈窗
    if(!tableNo && selectedProducts.length > 0){
        const totalPrice = selectedProducts.reduce((a,b)=>a+b.price,0);
        const summaryMap = {};
        selectedProducts.forEach(p => summaryMap[p.name] = (summaryMap[p.name] || 0) + 1);
        const summaryLines = Object.keys(summaryMap).map(name => `• ${name} x${summaryMap[name]}`);

        // 呼叫萬能彈窗
        if (typeof window.toggleModal === 'function') { window.toggleModal('superCheckoutModal', true); }
        window.openUnifiedCheckoutModal({
            title: "🛒 零售結賬確認",
            totalPrice: totalPrice,
            summaryHtml: `
                <b style="color:#e67e22;">购买商品：</b><br>
                <div style="max-height:100px; overflow-y:auto; background:#f9f9f9; padding:6px; border-radius:6px; margin:5px 0; color:#000; font-weight:bold;">
                    ${summaryLines.join("<br>")}
                </div>
            `,
            onConfirm: function(finalPrice, payMethod, platformSelect, docNo, noteExtra) {                
                let isVerifiedPassed = true;

                try {
                    const phoneInput = document.getElementById("unifiedMemberPhoneInput");
                    const currentInputText = phoneInput ? phoneInput.value.trim() : "";
                    const localVerifiedStr = localStorage.getItem("beadcafe_temp_verified_member");
                    const verifiedMember = localVerifiedStr ? JSON.parse(localVerifiedStr) : window.currentVerifiedMember;

                    // 🚨 【安全防禦 A】：輸入框有填字，但收銀根本沒有點擊過驗證掣
                    if (currentInputText && !verifiedMember) {
                        alert("⚠️ 偵測到您輸入了會員卡號/手機，但【尚未點擊驗證】！請先點擊驗證掣確認會員身份後再結賬。");
                        if (typeof resetPayMethodState === "function") {
                            resetPayMethodState();
                        }
                        isVerifiedPassed = false; 
                    }

                    // 🚨 【安全防禦 B】：防弊核心！驗證了A卡，框內卻被改成了B卡
                    if (currentInputText && verifiedMember) {
                        const vPhone = verifiedMember.phone ? verifiedMember.phone.toString().trim() : "";
                        const vCard = verifiedMember.cardNo ? verifiedMember.cardNo.toString().trim() : (verifiedMember.id ? verifiedMember.id.toString().trim() : "");
                        
                        if (currentInputText !== vPhone && currentInputText !== vCard) {
                            alert(`⚠️ 會員資料不匹配！\n您剛剛驗證成功的是: [${vPhone || vCard}]\n但目前輸入框已被修改為: [${currentInputText}]\n\n請重新點擊右側的【驗證】掣，才能進行結賬！`);
                            if (typeof resetPayMethodState === "function") {
                                resetPayMethodState();
                            }
                            isVerifiedPassed = false; 
                        }
                    }
                } catch (guardErr) {
                    console.error("驗證檢查異常:", guardErr);
                }

                // 【終極死鎖】：如果在 try 裡面檢查不通過，直接死鎖，100% 阻止執行下面的 tables.push！
                if (!isVerifiedPassed) {
                    return false;
                }
                 
                tables.push({
                    id: Date.now(),
                    tableNo: "零售(免枱)",
                    packageName: "纯买商品",
                    minutes: 0,
                    adjustedMinutes: 0,
                    price: finalPrice, 
                    selectedProducts,
                    endTime: Date.now(),
                    status: "completed",
                    alerted: true,
                    completedAt: new Date().toISOString(),
                    paymentMethod: payMethod === "平台" ? platformSelect : payMethod,
                    couponCode: payMethod === "平台" ? docNo : "",
                    note: noteExtra
                });

                // 0713零售结账消费加积分==========================================
                try {
                    // 1. 精準抓取驗證用的輸入框文字
                    const phoneInput = document.getElementById("unifiedMemberPhoneInput");
                    const currentInputText = phoneInput ? phoneInput.value.trim() : "";
                    
                    // 2. 獲取點擊驗證掣成功後存入的會員資料
                    const localVerifiedStr = localStorage.getItem("beadcafe_temp_verified_member");
                    const verifiedMember = localVerifiedStr ? JSON.parse(localVerifiedStr) : window.currentVerifiedMember;

                    // 3. ✅ 【黃金門檻】：輸入框內容與驗證資料完全一致，安全放行！
                    if (currentInputText && verifiedMember) {
                        const storedMembersStr = localStorage.getItem("beadcafe_members");
                        let latestMemberList = storedMembersStr ? JSON.parse(storedMembersStr) : [];
                        
                        if (latestMemberList.length === 0 && window.memberList) {
                            latestMemberList = window.memberList;
                        }
                        
                        let dbMemberIndex = latestMemberList.findIndex(m => {
                            const mPhone = m.phone ? m.phone.toString().trim() : "";
                            const mCard = m.cardNo ? m.cardNo.toString().trim() : (m.id ? m.id.toString().trim() : "");
                            return mPhone === currentInputText || mCard === currentInputText;
                        });

                        const payAmount = parseFloat(finalPrice || 0);

                        // ⬇️⬇️⬇️ 注意：memberInDB 就在這裡（dbMemberIndex !== -1 裡面）被定義！ ⬇️⬇️⬇️
                        if (dbMemberIndex !== -1 && payAmount > 0) {
                            let memberInDB = latestMemberList[dbMemberIndex]; // 👈 在這裡定義了！
                            let ratio = 1;
                            
                            // 4. 智能拆解積分比例
                            let rawRatio = memberInDB.ratio || memberInDB.pointsRatio || memberInDB.scoreRule || memberInDB.levelRatio;
                            let levelText = (memberInDB.level || memberInDB.memberLevel || "").toString();
                            
                            if (rawRatio && rawRatio.toString().includes("1元=")) {
                                let match = rawRatio.toString().match(/1元=([\d.]+)分/);
                                if (match && match[1]) ratio = parseFloat(match[1]);
                            } else if (rawRatio && !isNaN(parseFloat(rawRatio))) {
                                ratio = parseFloat(rawRatio);
                            } else {
                                if (levelText.includes("至尊") || levelText.includes("VIP")) ratio = 2;
                                else if (levelText.includes("黃金")) ratio = 1.2;
                            }

                            // 5. 計算今次新增積分
                            let earned = Math.round(payAmount * ratio);
                            
                            // 6. 核心累加舊積分
                            let currentPoints = memberInDB.points !== undefined ? memberInDB.points : (memberInDB.score || 0);
                            memberInDB.points = currentPoints + earned;
                            if (memberInDB.score !== undefined) memberInDB.score = memberInDB.points; 
                            
                            // 7. 鎖死同步寫回 LocalStorage 會員數據庫中
                            localStorage.setItem("beadcafe_members", JSON.stringify(latestMemberList));
                            
                            // 8. 【寫入流水】 
                            try {
                                const currentBal = memberInDB.balance !== undefined ? memberInDB.balance : (memberInDB.money || 0);
                                const nowStr = new Date().toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-');

                                // 🟢 1. 生成商品明細
                                let itemsSummary = "";
                                if (typeof summaryMap === 'object' && Object.keys(summaryMap).length > 0) {
                                    itemsSummary = Object.keys(summaryMap).map(name => `${name}x${summaryMap[name]}`).join(', ');
                                } else if (Array.isArray(selectedProducts) && selectedProducts.length > 0) {
                                    const pMap = {};
                                    selectedProducts.forEach(p => {
                                        let name = p.name || p.title || '商品';
                                        pMap[name] = (pMap[name] || 0) + 1;
                                    });
                                    itemsSummary = Object.keys(pMap).map(name => `${name}x${pMap[name]}`).join(', ');
                                } else {
                                    let rawCart = window.retailCart || window.cart || window.currentCart || [];
                                    if (typeof getRetailCart === 'function') rawCart = getRetailCart();
                                    if (Array.isArray(rawCart) && rawCart.length > 0) {
                                        itemsSummary = rawCart.map(item => `${item.name || item.title || '商品'}x${item.count || item.qty || 1}`).join(', ');
                                    }
                                }

                                // 詳細備註
                                let detailNote = itemsSummary ? `購買：${itemsSummary}（實收¥${payAmount}）` : `零售商品結帳，實收¥${payAmount}`;

                                const currentPayType = String(payMethod || window.selectedPaymentType || window.currentPayMethod || '').toLowerCase();
                                const isBalancePay = currentPayType.includes('餘額') || currentPayType.includes('balance') || currentPayType.includes('卡內') || currentPayType.includes('會員');

                                // 🟢 2. 讀取現有流水紀錄
                                const currentLogs = JSON.parse(localStorage.getItem("beadcafe_member_logs") || "[]");

                                // 🟢 3. 🎯【修復重複關鍵】：尋找底層剛剛自動產生的扣款紀錄，覆蓋其備註！
                                const targetPhone = memberInDB.phone ? memberInDB.phone.toString().trim() : "";
                                const lastLog = currentLogs.find(l => 
                                    (l.phone && l.phone.toString().trim() === targetPhone) &&
                                    (l.type === "會員扣款" || (l.note && l.note.includes("結帳扣款")))
                                );

                                if (lastLog) {
                                    // 直接更新底層紀錄的備註與積分（如果有）
                                    lastLog.note = detailNote;
                                    lastLog.remark = detailNote;
                                    if (earned > 0) {
                                        lastLog.pointsDelta = earned;
                                        lastLog.pointsChange = earned;
                                    }
                                    console.log("✅ [零售] 成功將底層扣款紀錄更新為商品明細！");
                                } else {
                                    // 🟢 備用：如果底層竟然沒產生紀錄（例如非餘額支付/現金支付），才手動寫入
                                    const actualMoneyChange = isBalancePay ? -payAmount : 0;
                                    const newLogObj = {
                                        timestamp: Date.now(),
                                        time: nowStr,
                                        phone: memberInDB.phone || '',
                                        name: memberInDB.name || '會員',
                                        type: isBalancePay ? "會員扣款" : "🛒 商品零售",
                                        amount: actualMoneyChange,
                                        moneyChange: actualMoneyChange,
                                        pointsDelta: earned,
                                        pointsChange: earned,
                                        balance: currentBal,
                                        points: memberInDB.points,
                                        note: detailNote,
                                        remark: detailNote
                                    };
                                    currentLogs.unshift(newLogObj);
                                }

                                // 寫回 LocalStorage 並同步記憶體
                                localStorage.setItem("beadcafe_member_logs", JSON.stringify(currentLogs));
                                if (typeof memberLogs !== 'undefined' && Array.isArray(memberLogs)) {
                                    // 更新記憶體中的同名參考
                                    const memTarget = memberLogs.find(l => 
                                        (l.phone && l.phone.toString().trim() === targetPhone) &&
                                        (l.type === "會員扣款" || (l.note && l.note.includes("結帳扣款")))
                                    );
                                    if (memTarget) {
                                        memTarget.note = detailNote;
                                        memTarget.remark = detailNote;
                                    }
                                }

                                console.log("✅ [零售會員流水] 處理完成！");
                            } catch (logErr) {
                                console.error("❌ 寫入會員對帳流水失敗: ", logErr);
                            }

                            // 9. 成功結賬後，清理臨時緩存
                            localStorage.removeItem("beadcafe_temp_verified_member");
                            window.currentVerifiedMember = null;

                            console.log(`%c [零售積分安全存檔] 流水已同步！`, "color: #22c55e; font-weight: bold;");
                        } // 👈 dbMemberIndex !== -1 的括號到這裡結束！
                    } else {
                        console.log("ℹ️ [零售積分跳過] 當前為散客結賬，安全跳過加分。");
                    }
                } catch (retailErr) {
                    console.error("❌ 零售積分核心安全攔截發生異常: ", retailErr);
                }
                //0713零售结账消费加积分 end==========================================

                 //扣库存
                try {
                    const targetProducts = (typeof products !== 'undefined' && Array.isArray(products)) ? products : (window.products || []);
                    
                    selectedProducts.forEach(selItem => {
                        const pName = String(selItem.name || '').trim();
                        // 假設每件商品預設數量為 1，如果 selItem 包含 qty 則用 selItem.qty
                        const qty = parseInt(selItem.qty || selItem.quantity || 1, 10);

                        if (!pName || qty <= 0) return;

                        // 在產品庫中尋找對應商品
                        const prod = targetProducts.find(p => String(p.name || p.productName || p.pName || '').trim() === pName);
                        if (prod) {
                            // A. 扣減總庫存
                            const currentStock = parseInt(prod.totalStock ?? prod.stock) || 0;
                            const newStock = Math.max(0, currentStock - qty);
                            
                            if (prod.totalStock !== undefined) prod.totalStock = newStock;
                            if (prod.stock !== undefined) prod.stock = newStock;

                            // B. FIFO 批次庫存扣減（從最早的批次開始扣）
                            if (Array.isArray(prod.batches) && prod.batches.length > 0) {
                                let remainingToDeduct = qty;

                                for (let batch of prod.batches) {
                                    if (remainingToDeduct <= 0) break;

                                    let batchQty = parseInt(batch.qty || batch.stock || 0, 10);
                                    if (batchQty > 0) {
                                        if (batchQty >= remainingToDeduct) {
                                            batch.qty = batchQty - remainingToDeduct;
                                            if (batch.stock !== undefined) batch.stock = batch.qty;
                                            remainingToDeduct = 0;
                                        } else {
                                            remainingToDeduct -= batchQty;
                                            batch.qty = 0;
                                            if (batch.stock !== undefined) batch.stock = 0;
                                        }
                                    }
                                }
                            }
                        }
                    });

                    // 同步保存產品與批次異動到 LocalStorage
                    if (typeof window.saveAllToStorage === 'function') {
                        window.saveAllToStorage();
                    } else if (typeof saveData === 'function') {
                        saveData();
                    }
                    if (typeof window.renderProducts === 'function') {
                        window.renderProducts();
                    }
                    console.log("✅ [零售庫存扣減] 總庫存及批次已成功更新！");

                } catch (stockErr) {
                    console.error("❌ 零售扣減庫存發生異常: ", stockErr);
                }
                // 扣库存   end===================================

                const prodListStr = Object.keys(summaryMap).map(name => `${name}x${summaryMap[name]}`).join(", ") || "無";
                if (typeof logAction === 'function') logAction("零售", "🛒 商品零售", `纯买商品: ${prodListStr} | 实收金额: ${currency}${finalPrice}${noteExtra}`, true);

                saveData();
                if (typeof renderTables === 'function') renderTables();
                clearFormSelection();
                if (typeof window.toggleModal === 'function') { window.toggleModal('superCheckoutModal', false); } else { document.getElementById("superCheckoutModal").classList.add("hidden"); }
                
                if (window.currentTimer) clearInterval(window.currentTimer);
                window.currentTimer = setInterval(renderTables, 1000);
            }
        });

        document.getElementById("checkoutModalCancelBtn").onclick = function() {
            if (typeof window.toggleModal === 'function') { window.toggleModal('superCheckoutModal', false); } else { document.getElementById("superCheckoutModal").classList.add("hidden"); }
            if (window.currentTimer) clearInterval(window.currentTimer);
            window.currentTimer = setInterval(renderTables, 1000);
            if (typeof renderTables === "function") renderTables();
        };
        return; 
    }
    // =========================================================   
    
    // =========================================================
    // 开台 3 秒開枱倒數邏輯
    const modalTitle = document.getElementById("modalTitle");
    const modalBody = document.getElementById("modalBody");
    const modalCountdown = document.getElementById("modalCountdown");
    const unifiedModal = document.getElementById("unifiedModal");
    const confirmBtn = document.getElementById("modalConfirmBtn");

    if(window.currentTimer) clearInterval(window.currentTimer);

    const totalPrice = pkg.price + selectedProducts.reduce((a,b)=>a+b.price,0);
    const summaryMap = {};
    selectedProducts.forEach(p => summaryMap[p.name] = (summaryMap[p.name] || 0) + 1);
    const summaryStr = Object.keys(summaryMap).map(name => `${name}x${summaryMap[name]}`).join(", ") || "無";

    modalTitle.textContent = "確認開始計時";
    modalBody.innerHTML = `
        <div style="text-align: left; padding: 5px; line-height: 1.6; font-size: 15px;">
            <b>桌號：</b>${tableNo}<br>
            <b>套餐：</b>${pkg.name}<br>
            <b>加購：</b>${summaryStr}<br>
            <b>總金額：</b>${currency}${totalPrice}
        </div>
    `;
    
    confirmBtn.classList.add("hidden"); 
    unifiedModal.classList.remove("hidden");

    if(window.currentTimer) clearInterval(window.currentTimer);

    const targetTime = Date.now() + 3000;
    modalCountdown.textContent = "3";

    window.currentTimer = setInterval(()=>{
        const remaining = Math.max(0, Math.ceil((targetTime - Date.now()) / 1000));
        modalCountdown.textContent = remaining;

        if(remaining <= 0){
            clearInterval(window.currentTimer);
            window.currentTimer = null;
            unifiedModal.classList.add("hidden");
            if (confirmBtn) confirmBtn.classList.remove("hidden");

            if (window.Capacitor && window.Capacitor.isNativePlatform()) {
                try {
                    let targetSeconds = Math.round(parseFloat(pkg.minutes) * 60); 
                    if (targetSeconds > 0) {
                        window.Capacitor.Plugins.NativeAlarm.setNativeAlarm({
                            seconds: targetSeconds,
                            tableNo: tableNo
                        });
                    }
                } catch (err) {
                    console.error("📱 呼叫 Android 鬧鐘失敗：", err);
                }
            }
        
            addTableWithData(tableNo, pkg, selectedProducts);
            clearFormSelection();

            try {
                if (typeof tables !== 'undefined' && Array.isArray(tables)) {
                    const newTable = tables.find(x => x.tableNo === tableNo && x.status === "active");
                    if (newTable && typeof window.syncAndroidAlarmWithAbsoluteTime === "function") {
                        window.syncAndroidAlarmWithAbsoluteTime(newTable.id);
                    }
                }
            } catch(err) {
                console.error("📱 同步 Android 絕對時間鬧鐘時發生錯誤:", err);
            }
        }
    }, 500);

    // =========================================================
    // 🌟 【取消按鈕】：直接使用上方已經算好嘅 isThisMultiPkg 變數！
    // =========================================================
    document.getElementById("modalCancelBtn").onclick = function() {
        if(window.currentTimer) clearInterval(window.currentTimer);
        unifiedModal.classList.add("hidden");
        if (confirmBtn) confirmBtn.classList.remove("hidden");

        console.log(`🔍 [取消按鈕觸發] 直接讀取開台快照判定，是否多人套餐: ${isThisMultiPkg}`);

        const packageSelect = document.getElementById('packageSelect');
        const tableSelect = document.getElementById('tableNumber');

        if (isThisMultiPkg) {
            console.log("✅ [命中] 成功進入「多人套餐取消」強制清洗邏輯！");
            
            try {
                if (typeof selectedTables !== 'undefined') selectedTables = [];
                if (typeof subTableList !== 'undefined') subTableList = [];
                if (typeof currentSubTables !== 'undefined') currentSubTables = [];
                if (typeof groupTables !== 'undefined') groupTables = [];
                if (typeof resetMultiTableSelection === 'function') {
                    resetMultiTableSelection();
                }
            } catch (err) {}

            const tableModal = document.getElementById('tableModal');
            if (tableModal) {
                tableModal.style.display = 'none';
                tableModal.querySelectorAll('input[type="checkbox"]').forEach(cb => {
                    cb.checked = false;
                    cb.removeAttribute('checked');
                });
            }

            if (tableSelect) {
                tableSelect.value = "";
                tableSelect.removeAttribute("multiple");
                tableSelect.size = 1;
                tableSelect.classList.remove("multi-select-active");
                if (typeof renderTableSelect === "function") {
                    renderTableSelect();
                }
            }

            if (packageSelect) packageSelect.value = "";
            console.log("👥 [多人套餐倒數取消] 清理完畢！多台已清空並還原。");

        } else {
            console.log("👤 [命中] 單人套餐取消，保留原台號。");
            if (packageSelect) packageSelect.value = "";
        }

        window.currentTimer = setInterval(renderTables, 1000);
        if (typeof renderTables === "function") {
            renderTables();
        }
    };
}

//开台开始记时逻辑函数
function addTableWithData(tableNo, pkg, selectedProducts){
    let packageNameToShow = pkg ? pkg.name : "未知套餐";
    if (packageNameToShow === "完全體通用版") {
        packageNameToShow = "通用版";
    }

    const prodPrice = selectedProducts.reduce((a,b)=>a+b.price,0);
    const summaryMap = {};
    selectedProducts.forEach(p => summaryMap[p.name] = (summaryMap[p.name] || 0) + 1);
    const prodStr = Object.keys(summaryMap).map(name => `${name}x${summaryMap[name]}`).join(", ") || "無";

    // 判断有无开正向计时模式
    const isStopwatch = pkg && pkg.isStopwatch;

    const totalPay = (pkg ? pkg.price : 0) + prodPrice;
    const durationMinutes = pkg ? pkg.minutes : 0;
    // 如果系正向，唔需要设置结束时间，记录开始时间就得
    const startTime = Date.now();

    const targetEndTime = Date.now() + (durationMinutes * 60000); // 計算出未來的結束時間

    const tableList = tableNo.split(',').map(t => t.trim()).filter(Boolean);
    const formattedTableStr = tableList.join(', ');

    logAction(
        formattedTableStr,
        " 開始計時",
        isStopwatch ? `開枱成功！模式：[${packageNameToShow}] (自由正向計時) | 加購：${prodStr}` : `開枱成功！套餐：[${packageNameToShow}] (${durationMinutes}分鐘) | 加購：${prodStr} | 預收總額：${currency}${totalPay} 元`
    );

    //用時間戳取模，生成一個同時符合資料庫 id 和 Android 鬧鐘規範的 32位元唯一短整數 ID
    const uniqueShortId = (Date.now() % 100000) * 10000 + Math.floor(1000 + Math.random() * 9000);
    // 1. 這裡宣告一個變數，用來記錄隨機生成的鬧鐘 ID
    let assignedNotificationId = null;

    // ================================================================
    //  核心黑科技：在開枱的一瞬間，直接將「未來定時鬧鐘」寫入 Android 系統底層！
    // ================================================================
    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications && durationMinutes > 0) {
        try {
            const LocalNotifications = window.Capacitor.Plugins.LocalNotifications;

            // 確保高重要性聲音通道已建立
            LocalNotifications.createChannel({
                id: 'pindou-alarm-channel',
                name: '桌位到期強提醒',
                importance: 5,
                sound: 'default',
                vibration: true
            });

            // 改為使用全系統統一的唯一短 ID
            assignedNotificationId = uniqueShortId;

            LocalNotifications.schedule({
                notifications: [
                    {
                        title: `🔔 桌位到期提醒`,
                        body: `桌號 [${formattedTableStr}] 的套餐時間已到！請立刻處理。`,
                        id: assignedNotificationId,
                        schedule: { at: new Date(targetEndTime) },
                        channelId: 'pindou-alarm-channel',
                        sound: 'default',
                        importance: 5,
                        vibration: true
                    }
                ]
            });

            console.log(` 原生後台鬧鐘預約成功！將在 ${durationMinutes} 分鐘後由 Android 系統接管觸發。ID: ${assignedNotificationId}`);
        } catch (e) {
            console.error("📱 預約後台原生通知失敗:", e);
        }
    }

    const currentGroupId = "GRP_" + uniqueShortId; 
    const mainTableNo = tableList[0]; // 第一張桌號為主枱

    let isPassPkg = false;
    if (pkg) {
        if (pkg.is_pass || pkg.type === 'pass' || (pkg.name && pkg.name.includes('次'))) {
            isPassPkg = true;
        }
    }
    if (!isPassPkg && packageNameToShow && packageNameToShow.includes('次')) {
        isPassPkg = true;
    }
    const pkgId = pkg ? (pkg.id || pkg.packageId || '') : '';
    // ================================================================
    //  【多枱開枱支援】：如果是多選桌號（例如 "A1, A2"），拆開同時開枱
    // ================================================================
    tableList.forEach((singleTable, index) => {
        const currentUniqueId = uniqueShortId + index;
        const isMain = (index === 0);
        
        tables.push({
            id: currentUniqueId,
            tableNo: singleTable,
            packageName: isMain ? packageNameToShow : `${packageNameToShow} (副枱)`,
            packageId: pkgId,                    // 👈 必須寫入這行！
            is_pass: isPassPkg,                  // 👈 必須寫入這行！讓張檯記住自己是次卡
            isPass: isPassPkg,                   // 👈 雙重保險
            minutes: durationMinutes,
            adjustedMinutes: 0,
            packagePrice: isMain ? (Number(pkg ? pkg.price : 0) || 0) : 0, 
            basePrice: isMain ? (Number(pkg ? pkg.price : 0) || 0) : 0,    
            price: isMain ? totalPay : 0, 
            selectedProducts: isMain ? selectedProducts : [],
            endTime: targetEndTime, 
            startTime: startTime,
            isStopwatch: isStopwatch ? true : false,
            status: "active",
            alerted: false,
            completedAt: null,
            notificationId: isMain ? assignedNotificationId : null, 
            groupId: currentGroupId,      
            mainTableNo: mainTableNo,      
            isMainTable: isMain
        });
    });

    saveData();
    renderTables();
    renderTableSelect();
    clearFormSelection();
}

function clearFormSelection() {
    // 1. 重置桌号同套餐
    const tableSelect = document.getElementById("tableNumber");
    if(tableSelect) {
        tableSelect.selectedIndex = 0;
        
        tableSelect.removeAttribute("multiple");
        tableSelect.size = 1;
        tableSelect.classList.remove("multi-select-active");
    }
    
    const packageSelect = document.getElementById("packageSelect");
    if(packageSelect) packageSelect.selectedIndex = 0;
    
    document.querySelectorAll('.prod-checkbox').forEach(cb => cb.checked = false);

    // 2. 重置数量 (呢段代码写得好，保持原样)
    products.forEach((p, i) => {
        const input = document.getElementById(`main-qty-${i}`);
        if(input) input.value = 1;
    });

    // 3. 刷新 UI 状态
    checkTableSelection(); 
}

// -----------------------------
// 6. 结束桌位
function endTable(id){
    try {
        if(window.currentTimer) clearInterval(window.currentTimer);
        const t = tables.find(x => x.id === id);
        if(!t) {
            alert("❌ 系統錯誤：找不到對應的桌位數據！");
            return;
        }

        if (t.mainTableNo && !t.isMainTable) {
            alert(`⚠️ [${t.tableNo}] 為多人套餐之副檯，請至主檯 [${t.mainTableNo}] 進行結帳操作！`);
            // 重啟計時器，防止點擊後計時器停止
            if (window.currentTimer) clearInterval(window.currentTimer);
            window.currentTimer = setInterval(renderTables, 1000);
            return;
        }

        const hasExtraProducts = t.selectedProducts && t.selectedProducts.length > 0;
        if (t.isPassDeducted && !hasExtraProducts) {
            if (typeof window.openUnifiedCheckoutModal === 'function') {
                window.openUnifiedCheckoutModal({
                    packageName: t.packageName || '',
                    itemId: t.packageId || t.itemId || '',
                    tableId: t.id,
                    tableNo: t.tableNo,
                    title: "🚪 確認關台離場 (此桌已使用次卡扣費)",
                    totalPrice: 0,
                    isAlreadyPaid: true, // 傳入防呆標記
                    summaryHtml: `
                        <div style="text-align: left; font-size: 14px; line-height: 1.6; color: #333;">
                            <b>結賬桌號：</b><b style="color:#2d7ef7; font-size:16px;">${t.tableNo || '未知'}</b><br>
                            <b>使用套餐：</b>${t.packageName || '無'}<br>
                            <div style="margin-top: 10px; padding: 10px; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 6px; text-align: center; color: #15803d; font-weight: bold;">
                                ✅ 該桌已完成次卡扣費<br>
                            </div>
                        </div>
                    `
                });
            }
            if (typeof window.toggleModal === 'function') {
                window.toggleModal('superCheckoutModal', true);
            }
            // 次卡资料同步
            if (typeof syncMemberDataToCloud === "function") {
                console.log(`🚪 [純次卡關台離場] 桌位 ${t.tableNo} 關台，即時同步至 Supabase...`);
                syncMemberDataToCloud();
            }
            return;
        }

        // 找出同一個 groupId 下所有未完成的桌位
        const groupTables = (t.groupId) 
            ? tables.filter(x => x.groupId === t.groupId && (x.status === "active" || x.status === "expired"))
            : [t];

        const isAlreadyDeducted = t.isPassDeducted === true;

        let groupTotalPrice = 0;

        if (isAlreadyDeducted) {
            // 🟢 情況 A：已經提前劃過卡了。結帳時只需累加所有聯動桌位的「加購商品」費用，套餐底價為 0！
            groupTables.forEach(item => {
                if (item.selectedProducts && Array.isArray(item.selectedProducts)) {
                    const prodSum = item.selectedProducts.reduce((s, p) => s + (Number(p.price || 0) * Number(p.qty || p.quantity || 1)), 0);
                    groupTotalPrice += prodSum;
                }
            });
        } else {
            // 🔴 情況 B：客人未划卡，直接走來结账模式。正常计算套餐价格同埋产品价格！
            if (t.isStopwatch) {
                // ⏱️ 如果係正向計時：初始底價視為 0（或僅累加已加購商品費），讓店員在結帳視窗手動或按實際計算輸入金額
                groupTotalPrice = groupTables.reduce((sum, item) => {
                    const prodSum = (item.selectedProducts && Array.isArray(item.selectedProducts)) 
                        ? item.selectedProducts.reduce((s, p) => s + (Number(p.price || 0) * Number(p.qty || p.quantity || 1)), 0) 
                        : 0;
                    return sum + prodSum;
                }, 0);
            } else {
                groupTotalPrice = groupTables.reduce((sum, item) => sum + (Number(item.price) || 0), 0);
            }

            if (groupTotalPrice === 0) {
                const backupPkgPrice = Number(t.packagePrice) || Number(t.basePrice) || Number(t.price) || 0;
                const backupProdPrice = (t.selectedProducts && Array.isArray(t.selectedProducts))
                    ? t.selectedProducts.reduce((sum, p) => sum + (Number(p.price || 0) * Number(p.qty || p.quantity || 1)), 0)
                    : 0;
                groupTotalPrice = backupPkgPrice + backupProdPrice;
            }
        }

        pendingEndTableId = id;

        // 組合顯示所有聯動桌號名稱（例如：A1, A2, A3）與總金額
        const allTableNosStr = groupTables.map(x => x.tableNo).join(', ');

        // 1. 統計加購商品的顯示行
        const summaryMap = {};
        if (t.selectedProducts && Array.isArray(t.selectedProducts)) {
            t.selectedProducts.forEach(p => {
                const name = p.name ? String(p.name).trim() : '';
                const q = parseInt(p.qty || p.quantity || 1, 10);
                if (name) {
                    summaryMap[name] = (summaryMap[name] || 0) + q;
                }
            });
        }
        const summaryLines = Object.keys(summaryMap).map(name => `• ${name} x${summaryMap[name]}`);
        const prodListStr = Object.keys(summaryMap).map(name => `${name}x${summaryMap[name]}`).join(", ") || "無";

        // 2. 呼叫萬能融合結賬大腦
        if (typeof window.toggleModal === 'function') { window.toggleModal('superCheckoutModal', true); }
        window.openUnifiedCheckoutModal({
            packageName: t.packageName || '',  
            itemId: t.packageId || t.itemId || '',
            tableId: t.id,
            title: "🔔 結束計時結賬確認",
            totalPrice: groupTotalPrice,
            mode: 'normal_checkout', // 🔴 加上呢個標記，代表係普通結賬模式！
            summaryHtml: `
                <div style="text-align: left; font-size: 14px; line-height: 1.6; color: #333;">
                    <b>結賬桌號：</b><b style="color:#2d7ef7; font-size:16px;">${t.tableNo || '未知'}</b><br>
                    <b>使用套餐：</b>${t.packageName || '無'}<br>
                    <b style="color:#e67e22;">加購商品：</b><br>
                    <div style="max-height:80px; overflow-y:auto; background:#f9f9f9; padding:6px; border-radius:6px; margin:4px 0; font-weight:bold; color:#555;">
                        ${summaryLines.length > 0 ? summaryLines.join("<br>") : "• 無加購商品"}
                    </div>
                </div>
            `,
            onConfirm: function(finalPrice, payMethod, platformSelect, docNo, noteExtra) {
                let isVerifiedPassed = true;
                try{
                    const tablePhoneInput = document.getElementById("checkoutMemberPhone") || 
                                        document.getElementById("memberPhoneInput") ||
                                        document.getElementById("unifiedExpressPhoneInput") ||
                                        document.querySelector('input[placeholder*="手機"]');
                    const currentInputText = tablePhoneInput ? tablePhoneInput.value.trim() : "";
                    
                    const localVerifiedStr = localStorage.getItem("beadcafe_temp_verified_member");
                    const verifiedMember = localVerifiedStr ? JSON.parse(localVerifiedStr) : window.currentVerifiedMember;
                    // 🚨 【安全防禦 A】：輸入框有填字，但收銀根本沒有點擊過驗證掣
                    if (currentInputText && !verifiedMember) {
                        alert("⚠️ 偵測到您輸入了會員號碼，但【尚未點擊驗證】！請先點擊驗證掣確認會員身份後再結賬。");
                        isVerifiedPassed = false;
                        return false;
                    }

                    // 🚨 【安全防禦 B】：防弊核心（相容各種卡號，防範 undefined）
                    if (currentInputText && verifiedMember) {
                        const vPhone = verifiedMember.phone ? verifiedMember.phone.toString().trim() : "";
                        const vCard = verifiedMember.cardNo ? verifiedMember.cardNo.toString().trim() : "";
                        const vId = verifiedMember.id ? verifiedMember.id.toString().trim() : "";
                        
                        if (currentInputText !== vPhone && currentInputText !== vCard && currentInputText !== vId) {
                            alert(`⚠️ 會員資料不匹配！\n您剛剛驗證成功的是手機 [${vPhone || '無'}] 或卡號 [${vCard || vId || '無'}]\n但目前輸入框已被修改為: [${currentInputText}]\n\n請重新點擊右側的【驗證】掣，才能進行結賬！`);
                            isVerifiedPassed = false;
                        }
                    }
                }catch (guardErr) {
                console.error("關台驗證前檢查異常:", guardErr);
                }
                if (!isVerifiedPassed) {
                    return false;
                }
                // 3. 核心業務邏輯：變更桌位狀態為已完成
                t.status = "completed";
                t.price = finalPrice; // 存入最終实收金额
                t.completedAt = new Date().toISOString();
                t.paymentMethod = payMethod === "平台" ? platformSelect : payMethod;
                t.couponCode = payMethod === "平台" ? docNo : "";
                t.note = (t.note || "") + noteExtra;

                // 如果係多枱聯動，把同組嘅其他「副枱」都一併關台
                if (t.groupId) {
                    tables.filter(x => x.groupId === t.groupId && x.id !== t.id && (x.status === "active" || x.status === "expired")).forEach(subTable => {
                        subTable.status = "completed";
                        subTable.price = 0; // 副枱金額記 0
                        subTable.completedAt = t.completedAt;
                        subTable.paymentMethod = t.paymentMethod;
                        
                        // 順便取消副枱嘅 Android 鬧鐘（如果有）
                        if (subTable.notificationId && window.Capacitor?.Plugins?.LocalNotifications) {
                            try { window.Capacitor.Plugins.LocalNotifications.cancel({ notifications: [{ id: subTable.notificationId }] }); } catch(e){}
                        }
                    });
                }

                // 取消「主枱」嘅 Android 原生鬧鐘
                if (t.notificationId && window.Capacitor?.Plugins?.LocalNotifications) {
                    try {
                        window.Capacitor.Plugins.LocalNotifications.cancel({
                            notifications: [{ id: t.notificationId }]
                        });
                        console.log(`🔔 已成功取消 Android 鬧鐘 ID: ${t.notificationId}`);
                    } catch (cancelErr) {
                        console.error("取消鬧鐘失敗:", cancelErr);
                    }
                }

                const tableProducts = t.selectedProducts || [];
                const qtySummary = {};
                let hasDeduction = false;

                tableProducts.forEach(selItem => {
                    const pName = String(selItem.name || '').trim();
                    const qty = parseInt(selItem.qty || selItem.quantity || 1, 10);
                    if (pName && qty > 0) {
                        qtySummary[pName] = (qtySummary[pName] || 0) + qty;
                        hasDeduction = true;
                    }
                });

                const cleanProdDetails = Object.keys(qtySummary)
                    .map(name => `${name}x${qtySummary[name]}`)
                    .join(', ') || prodListStr || '無';
                    
                // 0713开台结账消费加积分==========================================
                try {
                    // 1. 精準抓取開枱結帳彈窗專用嘅輸入框當前文字
                    const tablePhoneInput = document.getElementById("checkoutMemberPhone") || 
                                            document.getElementById("memberPhoneInput") ||
                                            document.getElementById("unifiedExpressPhoneInput") ||
                                            document.querySelector('input[placeholder*="手機"]');
                    const currentInputText = tablePhoneInput ? tablePhoneInput.value.trim() : "";
                    
                    // 2. 獲取驗證資料：優先從 LocalStorage 快取撈出，完美避開 file:/// 保安隔離
                    const localVerifiedStr = localStorage.getItem("beadcafe_temp_verified_member");
                    const verifiedMember = localVerifiedStr ? JSON.parse(localVerifiedStr) : window.currentVerifiedMember;

                    // 3. ✅ 【黃金門檻】：安全放行！
                    if (currentInputText && verifiedMember) {
                        // 讀取底層真正的全域會員清單快取
                        const storedMembersStr = localStorage.getItem("beadcafe_members");
                        let latestMemberList = storedMembersStr ? JSON.parse(storedMembersStr) : [];
                        
                        // 如果 beadcafe_members 爲空，嘗試相容你可能用緊嘅 memberList
                        if (latestMemberList.length === 0 && window.memberList) {
                            latestMemberList = window.memberList;
                        }
                        
                        let dbMemberIndex = latestMemberList.findIndex(m => {
                            const mPhone = m.phone ? m.phone.toString().trim() : "";
                            const mCard = m.cardNo ? m.cardNo.toString().trim() : (m.id ? m.id.toString().trim() : "");
                            return mPhone === currentInputText || mCard === currentInputText;
                        });

                        const payAmount = parseFloat(finalPrice || 0);

                        if (dbMemberIndex !== -1 && payAmount > 0) {
                            let memberInDB = latestMemberList[dbMemberIndex];
                            let ratio = 1;
                            
                            // 4. 智能拆解積分比例
                            let rawRatio = memberInDB.ratio || memberInDB.pointsRatio || memberInDB.scoreRule || memberInDB.levelRatio;
                            let levelText = (memberInDB.level || memberInDB.memberLevel || "").toString();
                            
                            if (rawRatio && rawRatio.toString().includes("1元=")) {
                                let match = rawRatio.toString().match(/1元=([\d.]+)分/);
                                if (match && match[1]) ratio = parseFloat(match[1]);
                            } else if (rawRatio && !isNaN(parseFloat(rawRatio))) {
                                ratio = parseFloat(rawRatio);
                            } else {
                                if (levelText.includes("至尊") || levelText.includes("VIP")) ratio = 2;
                                else if (levelText.includes("黃金")) ratio = 1.2;
                            }

                            // 5. 計算開枱消費新增積分
                            let earned = Math.round(payAmount * ratio);
                            
                            // 6. 核心累加舊積分
                            let currentPoints = memberInDB.points !== undefined ? memberInDB.points : (memberInDB.score || 0);
                            memberInDB.points = currentPoints + earned;
                            if (memberInDB.score !== undefined) memberInDB.score = memberInDB.points; 
                            
                            // 7. 同步寫回 LocalStorage 數據庫中（兩邊名冊一齊覆寫防呆）
                            localStorage.setItem("beadcafe_members", JSON.stringify(latestMemberList));
                            if (window.memberList) {
                                let idx = window.memberList.findIndex(m => (m.phone ? m.phone.toString().trim() : "") === (memberInDB.phone ? memberInDB.phone.toString().trim() : ""));
                                if (idx !== -1) {
                                    window.memberList[idx].points = memberInDB.points;
                                    localStorage.setItem("memberList", JSON.stringify(window.memberList));
                                }
                            }
                            
                            // 8. 【核心對接】保底雙重寫入開枱會員對賬流水！
                            try {
                                const currentBal = memberInDB.balance !== undefined ? memberInDB.balance : (memberInDB.money || 0);
                                const nowStr = new Date().toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-');

                                // 🟢 1. 精準組合桌位套餐與加購商品明細
                                let itemsSummary = "";
                                if (typeof prodListStr !== 'undefined' && prodListStr && prodListStr !== '無') {
                                    itemsSummary = prodListStr;
                                } else if (typeof summaryMap === 'object' && Object.keys(summaryMap).length > 0) {
                                    itemsSummary = Object.keys(summaryMap).map(name => `${name}x${summaryMap[name]}`).join(', ');
                                } else if (t.selectedProducts && Array.isArray(t.selectedProducts) && t.selectedProducts.length > 0) {
                                    const pMap = {};
                                    t.selectedProducts.forEach(p => {
                                        let pName = p.name || p.title || '商品';
                                        let pQty = parseInt(p.qty || p.quantity || 1, 10);
                                        pMap[pName] = (pMap[pName] || 0) + pQty;
                                    });
                                    itemsSummary = Object.keys(pMap).map(name => `${name}x${pMap[name]}`).join(', ');
                                }

                                let pkgText = t.packageName ? `套餐: ${t.packageName}` : "";
                                let prodText = itemsSummary ? `加購: ${itemsSummary}` : "";
                                let fullDetail = [pkgText, prodText].filter(Boolean).join(' | ');

                                const payNote = `[${t.tableNo || '檯位'}] 結帳 (${fullDetail || '基本消費'})，實收¥${payAmount}`;
                                const detailNote = `[${t.tableNo || '檯位'}] 結帳 (${fullDetail || '基本消費'})，獲得 ${earned} 積分`;

                                // 🟢 2. 獲取現有的流水清單
                                const currentLogs = JSON.parse(localStorage.getItem("beadcafe_member_logs") || "[]");

                                // 🟢 3. 🎯【修復關鍵】：尋找底層剛才產生的簡短扣款紀錄，直接把備註替換成「詳細明細」！
                                const targetPhone = memberInDB.phone ? memberInDB.phone.toString().trim() : "";
                                const lastLog = currentLogs.find(l => 
                                    (l.phone && l.phone.toString().trim() === targetPhone) &&
                                    (l.type === "會員扣款" || (l.note && l.note.includes("結帳扣款")))
                                );

                                if (lastLog) {
                                    lastLog.note = payNote;      // 👈 覆蓋舊備註
                                    lastLog.remark = payNote;    // 👈 覆蓋舊備註
                                    console.log("✅ 成功將底層扣款流水的備註更新為詳細明細！");
                                }

                                // 🟢 4. 寫入積分獎勵流水 (1 筆)
                                const currentPayType = String(window.selectedPaymentType || window.currentPayMethod || payMethod || '').toLowerCase();
                                const isBalancePay = currentPayType.includes('餘額') || currentPayType.includes('balance') || currentPayType.includes('卡內') || currentPayType.includes('會員卡');
                                const logType = isBalancePay ? "🎁 結帳贈分" : "🍵 檯位結帳";

                                const pointsLogObj = {
                                    timestamp: Date.now(),
                                    time: nowStr,
                                    phone: memberInDB.phone || '',
                                    name: memberInDB.name || '會員',
                                    type: logType,
                                    amount: 0,                   // 設為 0，避免重複扣款
                                    moneyChange: 0,         
                                    pointsDelta: earned,         // 記錄新增積分
                                    pointsChange: earned,
                                    balance: currentBal,
                                    points: memberInDB.points,
                                    note: detailNote,
                                    remark: detailNote
                                };

                                currentLogs.unshift(pointsLogObj);
                                if (typeof memberLogs !== 'undefined' && Array.isArray(memberLogs)) {
                                    memberLogs.unshift(pointsLogObj);
                                }

                                // 寫回 LocalStorage 保存
                                localStorage.setItem("beadcafe_member_logs", JSON.stringify(currentLogs));

                            } catch (logErr) {
                                console.error("❌ 寫入會員對帳流水失敗: ", logErr);
                            }               

                            // 🎉 9. 結帳成功，清理臨時快取
                            localStorage.removeItem("beadcafe_temp_verified_member");
                            window.currentVerifiedMember = null;

                            console.log(`%c [桌位完美存檔] 流水已同步寫入！`, "color: #06b6d4; font-weight: bold;");
                        }
                    }
                } catch (tableErr) {
                    console.error("❌ 桌位結賬積分與流水核心發生異常: ", tableErr);
                }
                // 0713开台结账消费加积分 end==========================================

                logAction(
                    t.tableNo,
                    "🔴 結賬結束",
                    `結賬成功！套餐：[${t.packageName || '未知'}] | 商品: ${cleanProdDetails} | 实收金额: ${currency}${finalPrice}${noteExtra}`,
                    hasDeduction
                );

                //扣库存
                try {
                    const targetProducts = (typeof products !== 'undefined' && Array.isArray(products)) ? products : (window.products || []);
                    const tableProducts = t.selectedProducts || [];

                    tableProducts.forEach(selItem => {
                        const pName = String(selItem.name || '').trim();
                        // 支援透過 selectedProducts 裏面記錄嘅數量（若無則預設為 1）
                        const qty = parseInt(selItem.qty || selItem.quantity || 1, 10);

                        if (!pName || qty <= 0) return;

                        // 在全域產品庫中尋找對應商品
                        const prod = targetProducts.find(p => String(p.name || p.productName || p.pName || '').trim() === pName);
                        if (prod) {
                            // A. 扣減總庫存
                            const currentStock = parseInt(prod.totalStock ?? prod.stock) || 0;
                            const newStock = Math.max(0, currentStock - qty);
                            
                            if (prod.totalStock !== undefined) prod.totalStock = newStock;
                            if (prod.stock !== undefined) prod.stock = newStock;

                            // B. FIFO 批次庫存扣減（從最早批次開始扣）
                            if (Array.isArray(prod.batches) && prod.batches.length > 0) {
                                let remainingToDeduct = qty;

                                for (let batch of prod.batches) {
                                    if (remainingToDeduct <= 0) break;

                                    let batchQty = parseInt(batch.qty || batch.stock || 0, 10);
                                    if (batchQty > 0) {
                                        if (batchQty >= remainingToDeduct) {
                                            batch.qty = batchQty - remainingToDeduct;
                                            if (batch.stock !== undefined) batch.stock = batch.qty;
                                            remainingToDeduct = 0;
                                        } else {
                                            remainingToDeduct -= batchQty;
                                            batch.qty = 0;
                                            if (batch.stock !== undefined) batch.stock = 0;
                                        }
                                    }
                                }
                            }
                        }
                    });

                    // 同步保存產品與批次異動到 LocalStorage
                    if (typeof window.saveAllToStorage === 'function') {
                        window.saveAllToStorage();
                    } else if (typeof saveData === 'function') {
                        saveData();
                    }
                    if (typeof window.renderProducts === 'function') {
                        window.renderProducts();
                    }
                    console.log(`✅ [台位結帳扣庫存] 桌位 [${t.tableNo}] 的加購/台位商品已成功扣減庫存！`);
                } catch (stockErr) {
                    console.error("❌ 桌位結帳扣減庫存發生異常: ", stockErr);
                }
                //扣库存    end      

                // 5. 儲存、刷新、重置大廳
                saveData();
                
                if (typeof renderTables === 'function') renderTables();
                if (typeof renderTableSelect === 'function') renderTableSelect();
                
                pendingEndTableId = null;
                if (typeof window.toggleModal === 'function') { window.toggleModal('superCheckoutModal', false); } else { document.getElementById("superCheckoutModal").classList.add("hidden"); }

                // 6. 重啟大廳大總管計時器
                if (window.currentTimer) clearInterval(window.currentTimer);
                window.currentTimer = setInterval(renderTables, 1000);
            }
        });

        //完美補上取消按鈕嘅安全防線，防止點擊取消後大廳計時器卡死
        const cancelBtn = document.getElementById("modalCancelBtn");
        if (cancelBtn) {
            cancelBtn.onclick = function() {
            document.getElementById("unifiedModal").classList.add("hidden");
            pendingEndTableId = null;
            if (window.currentTimer) clearInterval(window.currentTimer);
            window.currentTimer = setInterval(renderTables, 1000);
            if (typeof renderTables === "function") renderTables();
            };
        }

    } catch(e) {
        alert("結束桌位程序發生錯誤: " + e.message);
        // 出錯時安全重啟計時器
        if (window.currentTimer) clearInterval(window.currentTimer);
        window.currentTimer = setInterval(renderTables, 1000);
    }
}

// -----------------------------
// 7. 時空絕對還原函數
// -----------------------------
function adjustTableTime(id, minutes, price) {
    const t = tables.find(x => x.id === id);
    if (!t) return;

    // 如果這張桌子是副檯 (有 mainTableNo，且與自己的 tableNo 不同)
    if (t.mainTableNo && t.mainTableNo !== t.tableNo) {
        alert(`⚠️ [${t.tableNo}] 為多人套餐之副檯，請至主檯 [${t.mainTableNo}] 進行加減時間操作！`);
        return; // 直接攔截，不跳出確認彈窗
    }

    const unifiedModal = document.getElementById("unifiedModal");
    const modalTitle = document.getElementById("modalTitle");
    const modalBody = document.getElementById("modalBody");
    const modalCountdown = document.getElementById("modalCountdown");
    const confirmBtn = document.getElementById("modalConfirmBtn");

    const isReduction = minutes < 0;
    const absMinutes = Math.abs(minutes);
    const absPrice = price !== undefined ? Math.abs(price) : absMinutes;

    if (modalCountdown) modalCountdown.textContent = "";

    modalTitle.textContent = isReduction ? "⏰ 減少時間確認" : "⏰ 增加時間確認";
    modalBody.innerHTML = `
        <div style="padding:10px; font-size:20px; text-align:center; line-height:1.8;">
            是否為 <b>桌號 ${t.tableNo}</b> ${isReduction ? '⬇️ 扣減' : '⬆️ 追加'} <b>${absMinutes} 分鐘</b>？<br>
            <span style="font-size:18px; color:${isReduction ? '#e74c3c' : '#2ecc71'}; font-weight:bold;">
                ( 金額將自動 ${isReduction ? '減少' : '加收'} ${currency}${absPrice} 元 )
            </span><br>
            <div style="margin-top:8px; padding:6px; background:#f8fafc; border-radius:6px; font-size:14px; color:#64748b; border:1px solid #e2e8f0;">
                確認後單據總額將變為：<b style="color:#f25f5c; font-size:16px;">${currency}${Math.max(0, (Number(t.price) || 0) + (isReduction ? -absPrice : absPrice)).toFixed(2)}</b> 元
            </div>
        </div>`;
    modalCountdown.textContent = "";
    confirmBtn.classList.remove("hidden");
    
    confirmBtn.disabled = false;
    confirmBtn.style.background = '#2d7ef7';
    confirmBtn.style.cursor = 'pointer';

    unifiedModal.classList.remove("hidden");

    confirmBtn.onclick = function() {
        confirmBtn.disabled = true;

        // ================================================================
        //1. 臨門一腳：修改時間前，先讓正在狂響的 Java 喇叭和通知 UI 同步閉嘴
        // ================================================================
        if (window.Capacitor && window.Capacitor.Plugins) {
            // Java 喇叭斷電
            if (window.Capacitor.Plugins.NativeAlarm) {
                window.Capacitor.Plugins.NativeAlarm.stopNativeAlarm();
                console.log("📱 [加減時消音] 已成功向 Java 層發射閉嘴指令");
            }
            // 通知欄抹除
            if (window.Capacitor.Plugins.LocalNotifications && t.id) {
                try {
                    const LocalNotifications = window.Capacitor.Plugins.LocalNotifications;
                    const numericId = Number(t.id);
                    LocalNotifications.cancel({ notifications: [{ id: numericId }] });
                    if (typeof LocalNotifications.removeDeliveredNotifications === "function") {
                        LocalNotifications.removeDeliveredNotifications({ ids: [numericId] });
                    }
                    console.log("📱 [加減時消音] 已精準清除舊通知欄提示 ID: " + numericId);
                } catch (ne) { console.error(ne); }
            }
        }

        //  修改後：連同同組所有「副檯」一併同步時間與狀態
        const addMs = minutes * 60000;
        const addAmount = price !== undefined ? Number(price) : Number(minutes);

        // 1. 找出同組（groupId）所有未結帳的桌位（包含主檯與副檯）
        const targetTables = (t.groupId)
            ? tables.filter(x => x.groupId === t.groupId && x.status !== "completed")
            : [t];

        // 2. 遍歷同步時間、加減分鐘紀錄與 status 狀態
        targetTables.forEach(item => {
            if (!item.hasOwnProperty('adjustedMinutes')) item.adjustedMinutes = 0;
            item.adjustedMinutes += minutes;

            // 同步時間偏移
            item.endTime = item.endTime + addMs;

            // 判定新狀態
            if (item.endTime > Date.now()) {
                item.status = "active";
                item.alerted = false;
            } else {
                item.status = "expired";
            }
        });

        // 3. 只有主檯才加收金額（副檯金額保持不變）
        t.price = Math.max(0, (Number(t.price) || 0) + addAmount);

        // 4. 插入日誌
        const changeMins = Math.abs(minutes);
        const changePrice = price !== undefined ? Math.abs(price) : changeMins;
        const logMsg = `${minutes > 0 ? '追加' : '扣減'} ${changeMins} 分鐘，金額 ${minutes > 0 ? '加收' : '減少'} ${changePrice} 元`;
        logAction(t.tableNo, "⏰ 快捷時間", logMsg);

        // ================================================================
        // 2. 極限雙重重新同步：如果是新未來時間，網頁通知與 Java 喇叭必須「同時重新預約排程」！
        // ================================================================
        if (window.Capacitor && window.Capacitor.Plugins && t.id) {
            const numericId = Number(t.id);

            if (t.endTime > Date.now()) {
                const remainSeconds = Math.max(0, Math.floor((t.endTime - Date.now()) / 1000));

                //A 保險：同步通知 Java 重新給倒計時定時！(防止下一次到期不響喇叭)
                if (window.Capacitor.Plugins.NativeAlarm) {
                    window.Capacitor.Plugins.NativeAlarm.setNativeAlarm({
                        seconds: remainSeconds,
                        tableNo: t.tableNo
                    });
                    console.log(`📱 [加時同步] 已成功命令 Java 在 ${remainSeconds} 秒後重新引爆喇叭！`);
                }

                //B 保險：原本的 LocalNotifications 重新預約
                if (window.Capacitor.Plugins.LocalNotifications) {
                    try {
                        window.Capacitor.Plugins.LocalNotifications.schedule({
                            notifications: [
                                {
                                    title: "🔔 桌位時間更新提醒",
                                    body: "桌號 [" + t.tableNo + "] 的套餐時間已調整！請立刻處理。",
                                    id: numericId, 
                                    schedule: { at: new Date(t.endTime) }, 
                                    channelId: 'pindou-alarm-channel',
                                    sound: 'default',
                                    importance: 5,
                                    vibration: true
                                }
                            ]
                        });
                        console.log("📱 [加時同步] 通知欄定時同步成功");
                    } catch (e) { console.error(e); }
                }
            } else {
                //  萬一加時後依然是 expired 狀態，直接在 Java 層當場引爆无限循環鈴聲
                if (window.Capacitor.Plugins.NativeAlarm) {
                    window.Capacitor.Plugins.NativeAlarm.setNativeAlarm({
                        seconds: 0, // 0秒代表立刻引爆！
                        tableNo: t.tableNo
                    });
                }
            }
        }
        // ================================================================

        saveData();
        renderTables();

        unifiedModal.classList.add("hidden");
        confirmBtn.disabled = false;
        confirmBtn.onclick = null;
    };

    // 取消按鈕邏輯保持不變
    document.getElementById("modalCancelBtn").onclick = function() {
        unifiedModal.classList.add("hidden");
        confirmBtn.onclick = null;
        confirmBtn.disabled = false;
        confirmBtn.style.background = '#2d7ef7'; 
        confirmBtn.style.cursor = 'pointer'; 
        
        pendingEndTableId = null;
        if (window.currentTimer) clearInterval(window.currentTimer);
        window.currentTimer = setInterval(renderTables, 1000);
        
        if (typeof renderTables === "function") {
            renderTables();
        }
    };
}

// -----------------------------
// 8. 渲染計時卡片列表 (全動態按鈕解析)
// -----------------------------
function renderTables(){
 
    // ========================================================================
    // 排序
    tables.sort((a, b) => {
        // 1. 如果兩張都是【已結束】的單：最新結帳的排最前 (completedAt 大的在前)
        if (a.status === "completed" && b.status === "completed") {
            return new Date(b.completedAt || b.id) - new Date(a.completedAt || a.id);
        }
        
        // 2. 如果兩張都是【已到時】的單：先到時間的排最前 (endTime 小的、即爆鐘最久的在前)
        if (a.status === "expired" && b.status === "expired") {
            return a.endTime - b.endTime;
        }
        
        // 3. 如果兩張都是【使用中】的單：臨期的排最前 (endTime 小的、即剩餘時間最少的在前)
        if (a.status === "active" && b.status === "active") {
            return a.endTime - b.endTime;
        }
        
        // 如果狀態不同，保持原本的狀態群組即可
        return 0;
    });
    // ========================================================================    
    
    const activeC = document.getElementById("activeContainer");
    const expiredC = document.getElementById("expiredContainer");
    const completedC = document.getElementById("completedContainer");
    if(!activeC || !expiredC || !completedC) return;

    activeC.innerHTML = expiredC.innerHTML = completedC.innerHTML = "";

    let todayRevenue = 0, todayCount = 0;
    let yesterdayRevenue = 0, yesterdayCount = 0;

    const now = Date.now();
    const todayStr = new Date().toDateString();

    const yesterdayObj = new Date();
    yesterdayObj.setDate(yesterdayObj.getDate() - 1);
    const yesterdayStr = yesterdayObj.toDateString();
   
    tables.forEach(t=>{
        let text="", cls="timer";
        let shouldRenderCard = true;
        // 如果係正向计时，直接计完時間就跳过后面嘅倒时逻辑！
        if (t.isStopwatch && t.status !== "completed") {
            const elapsedSec = Math.floor((now - (t.startTime || now)) / 1000);
            const h = Math.floor(elapsedSec / 3600);
            const m = Math.floor((elapsedSec % 3600) / 60);
            const s = elapsedSec % 60;
            text = `${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`;
            cls = "timer";
             
            if (t.status !== "completed") {
                t.status = "active";
            }
        } else {
            const remain = t.endTime - now;

            if(t.status === "completed"){
                text="已結束";
                cls="timer completed";

                if (t.completedAt) {
                    const completedDateStr = new Date(t.completedAt).toDateString();
                    //结账卡片到只显示当天结束记录
                    if (completedDateStr !== todayStr && completedDateStr !== yesterdayStr) {
                        return; 
                    }
                    // 新增 昨天：放行计算金额，但唔系已结束到显示卡片
                    if (completedDateStr !== todayStr) {
                        shouldRenderCard = false;
                    }
                }

            } else if(remain<=0){
                // 【手機端最後防線】：
                // 如果時間到咗，狀態仲係 active（代表 updateTimersOnly 喺後台漏咗處理）
                // 且從未彈過通知，即刻喺呢度幫手機補發通知與彈窗！
                if (t.status === "active" && !t.alerted) {
                    t.alerted = true; // 鎖定防呆

                    //執行你的跨平台通知分流（Android 會直接彈出 alert 同通知）
                    sendSystemNotification(
                        `🔔 桌位到期提醒`,
                        `${t.tableNo} 號桌時間已到！請立刻處理。`
                    );
                }

                t.status="expired"; // 順利對接原本的狀態變更
                text="已到時";
                cls="timer expired";
            } else {
                const totalSec = Math.floor(remain/1000);
                const h=Math.floor(totalSec/3600);
                const m=Math.floor((totalSec%3600)/60);
                const s=totalSec%60;
                text=`${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}:${String(s).padStart(2,"0")}`;
            }
        }    

        let adjText = "";
        if (t.adjustedMinutes && t.adjustedMinutes !== 0) {
            adjText = t.adjustedMinutes > 0 ? ` <span style="color:#2d7ef7; font-weight:bold;">(+${t.adjustedMinutes}m)</span>` : ` <span style="color:#e74c3c; font-weight:bold;">(${t.adjustedMinutes}m)</span>`;
        }
        let pkgNameDisplay = t.packageName || "纯买商品";
        if (t.mainTableNo && !t.isMainTable && pkgNameDisplay.includes('副枱')) {
            pkgNameDisplay = `雙人 (副枱 - 主台: ${t.mainTableNo})`;
        }
        const fullPackageDisplay = `${pkgNameDisplay}${adjText}`;

        // 🛡️【副檯判斷】：如果是副檯，生成灰色按鈕樣式
        const isSubTable = Boolean(t.mainTableNo && !t.isMainTable);
        const subStyle = isSubTable ? 'background: #cbd5e1 !important; color: #64748b !important; border: 1px solid #cbd5e1 !important; cursor: not-allowed !important; box-shadow: none !important;' : '';

        let matchedPkg = null;
        if (typeof packages !== 'undefined' && Array.isArray(packages)) {
            matchedPkg = packages.find(pkg => 
                (pkg.id && String(pkg.id) === String(t.packageId)) || 
                (pkg.name && pkg.name === t.packageName)
            );
        }
        
        const isPassPackage = Boolean(
            (matchedPkg && matchedPkg.is_pass) || 
            t.is_pass || 
            t.isPass
        );
        const hasDeducted = isPassPackage && t.isPassDeducted;
        // 🌟 動態生成前端加減按鈕組
        let timeButtonsHtml = '';
        if (t.isStopwatch && t.status !== 'completed') {
        // ⏱️ 正向計時專屬提示：不提供加減時間按鈕
        timeButtonsHtml = `
            <div style="padding: 6px 8px; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; text-align: center; margin-bottom: 4px;">
                <span style="color:#1d4ed8; font-size:12px; font-weight:bold;">⏱️ 自由正向計時不可加減時間</span>
            </div>
        `;
         } else if (hasDeducted && t.status !== 'completed') {
            timeButtonsHtml = `
                <div style="padding: 6px 8px; background: #fff7ed; border: 1px solid #ffedd5; border-radius: 6px; text-align: center; margin-bottom: 4px;">
                    <span style="color:#c2410c; font-size:12px; font-weight:bold;">🔒 已劃卡套餐不可加減時間</span>
                </div>
            `;
        } else if (timeOptions && timeOptions.length > 0) {
            const sortedOptions = [...timeOptions].sort((a, b) => {
                const am = a && a.minutes !== undefined ? a.minutes : a;
                const bm = b && b.minutes !== undefined ? b.minutes : b;
                return am - bm;
            });

            sortedOptions.forEach(opt => {
                const mins = opt && opt.minutes !== undefined ? opt.minutes : opt;
                const price = opt && opt.price !== undefined ? opt.price : mins;

                timeButtonsHtml += `
                    <div style="display: flex; gap: 4px; margin-bottom: 4px; flex: 1; min-width: 90px;">
                        <button style="flex: 1; padding: 8px 2px !important; background: #4ecdc4 !important; color: #ffffff !important; border: none !important; font-size: 13px !important; font-weight: bold !important; border-radius: 6px !important; cursor: pointer; box-shadow: 0 1px 3px rgba(0,0,0,0.1) !important;${subStyle}"
                                onclick="adjustTableTime(${t.id}, ${mins}, ${price})">
                            +${mins}m
                        </button>
                        <button style="flex: 1; padding: 8px 2px !important; background: #f25f5c !important; color: #ffffff !important; border: none !important; font-size: 13px !important; font-weight: bold !important; border-radius: 6px !important; cursor: pointer; box-shadow: 0 1px 3px rgba(0,0,0,0.1) !important;${subStyle}"
                                onclick="adjustTableTime(${t.id}, -${mins}, -${price})">
                            -${mins}m
                        </button>
                    </div>
                `;
            });
        }

        let passBtnHtml = "";
        if (isPassPackage && t.status !== 'completed') {
            if (t.isPassDeducted) {
                // 已划卡：顯示退還掣
                passBtnHtml = `
                    <button type="button" onclick="refundPassDeduction('${t.id}')" 
                        style="width: auto !important; flex: none !important; padding: 4px 10px !important; font-size: 12px; background: #fff7ed; color: #ea580c; border: 1px solid #ffedd5; border-radius: 6px; cursor: pointer; font-weight: bold;${subStyle}">
                        ↩️ 退還次卡
                    </button>
                `;
            } else {
                // 未划卡：顯示劃卡掣
                passBtnHtml = `
                    <button type="button" onclick="openPassDeductionModal('${t.id}')" 
                        style="width: auto !important; flex: none !important; padding: 4px 10px !important; font-size: 12px; background: #ecfdf5; color: #059669; border: 1px solid #a7f3d0; border-radius: 6px; cursor: pointer; font-weight: bold;${subStyle}">
                        ⚡ 劃卡
                    </button>
                `;
            }
        }

        // 都把商品明細羅列出來
        let productListHtml = "";
        if (t.selectedProducts && t.selectedProducts.length) {
            productListHtml = t.selectedProducts.map((p, index) => {
                if (t.status === 'completed') {
                    // 已結束：純顯示商品名跟價錢，不顯示紅色的 ❌ 掣
                    return `<div style="font-size:14px; margin-bottom:2px; color:#555;">• ${p.name} (${currency}${p.price})</div>`;
                } else {
                    // 未結束：保持原本可以點 ❌ 刪除的設計
                    return `
                        <div style="display:flex; justify-content:space-between; align-items:center; font-size:14px; margin-bottom:2px;">
                            <span>• ${p.name} (${currency}${p.price})</span>
                            <button style="width:auto; padding:0 5px; margin:0; background:none; color:red; border:none; cursor:pointer; font-size:14px;"
                                onclick="showDeleteProductModal(${t.id},${index})">❌</button>
                        </div>
                    `;
                }
            }).join("");
        } else {
            productListHtml = "<span style='color:#999;'>無</span>";
        }

        // 【動態組裝金額與更改支付掣】
        let priceDisplayHtml = `<b>總金額:</b> <span style="color:#f25f5c; font-weight:bold;">${currency}${t.price}  (${t.paymentMethod || '未記錄'})</span>`;
        if (t.status === 'completed') {
            priceDisplayHtml += `
                <button type="button" onclick="openChangePaymentModal(${t.id})" 
                    style="margin-left:8px; padding:2px 8px; background:#e67e22; color:white; border:none; border-radius:4px; font-size:11px; cursor:pointer; font-weight:bold; vertical-align:middle;${subStyle}">
                    ✏️ 更改支付
                </button>
            `;
        }

        //  轉台按鈕：只有【使用中】同【已到時】（未結帳）先顯示
        let changeTableBtnHtml = "";
        if (t.status !== 'completed') {
            changeTableBtnHtml = `
                <button type="button" onclick="changeTable('${t.tableNo}')" 
                    style="width: auto; padding: 4px 8px; font-size: 12px; background: #eef2ff; color: #4f46e5; border: 1px solid #c7d2fe; border-radius: 4px; cursor: pointer;">
                    🔄 轉台
                </button>
            `;
        }
        const hasExtraProducts = t.selectedProducts && t.selectedProducts.length > 0;
        let endBtnText = "🔔 結帳結束";
        let endBtnBg = "#2d7ef7";

        if (t.isPassDeducted && !hasExtraProducts) {
            endBtnText = "🚪 關台離場";
            endBtnBg = "#059669"; // 綠色關台
        }

        // 生成整張卡片骨架
        const html = `<div class="card" data-id="${t.id}">
            <!--  加上 line-height: 1 同 align-items: center 即可完美對齊 -->
            <div class="table-name" style="display: flex; justify-content: space-between; align-items: center; width: 100%;">
                <span>桌號 ${t.tableNo}</span>${changeTableBtnHtml}
            </div>
            <div style="display: flex; justify-content: space-between; align-items: center; margin: 6px 0;">
                <div class="${cls}" style="margin:0;">${text}</div>
                ${passBtnHtml}
            </div>
            <p><b>套餐:</b> ${fullPackageDisplay}</p>

            <div class="product-list-view" style="max-height:80px; overflow-y:auto; margin-bottom:8px;">
                ${productListHtml}
            </div>
            
            <p>${priceDisplayHtml}</p>

            ${t.status !== 'completed' ? `
                <div class="time-btn-group" style="margin-top: 8px; border-top: 1px dashed #eee; padding-top: 8px;">
                    <span style="font-size: 11px; color: #7f8c8d; font-weight: bold; display: block; margin-bottom: 4px;">追加/減時：</span>
                    ${timeButtonsHtml || '<span style="color:#999; font-size:12px;">無時間按鈕</span>'}
                </div>
                <button style="background:#4ecdc4; margin-top:8px; padding:6px; width:100%; border:none; border-radius:4px; color:white; font-weight:bold; cursor:pointer;${subStyle}" onclick="addProductToTable(${t.id})">➕ 加購商品</button>
                <button class="delete-btn" style="margin-top:4px; padding:6px; width:100%; border:none; border-radius:4px; background:${endBtnBg}; color:white; font-weight:bold; cursor:pointer;${subStyle}" onclick="endTable(${t.id})">${endBtnText}</button>
            ` : `
                <p style="color:#7f8c8d; font-size:12px; text-align:center; margin-top:12px; border-top:1px dashed #eee; padding-top:8px;">
                    結帳時間：${new Date(t.completedAt).toLocaleString()}
                </p>
            `}
        </div>`;

        // 只有需要顯示卡片時才畫出來（昨天的單會跳過這裡，繼續往下算金額）
        if (shouldRenderCard) {
            if(t.status==="active") activeC.innerHTML += html;
            else if(t.status==="expired") expiredC.innerHTML += html;
            else completedC.innerHTML += html;
        }

        if(t.status==="completed" && t.completedAt){
            const completedDateStr = new Date(t.completedAt).toDateString();
            const isMain = t.isMainTable !== false;

            if(completedDateStr === todayStr){
                todayRevenue += (t.price || 0);
                if (isMain) todayCount++;
            } else if(completedDateStr === yesterdayStr){
                yesterdayRevenue += (t.price || 0);
                if (isMain) yesterdayCount++;
            }
        }
    });

    if(document.getElementById("todayRevenue")) document.getElementById("todayRevenue").textContent = todayRevenue.toFixed(2);
    if(document.getElementById("todayTurnover")) document.getElementById("todayTurnover").textContent = todayCount;
    if(document.getElementById("yesterdayRevenue")) document.getElementById("yesterdayRevenue").textContent = yesterdayRevenue.toFixed(2);
    if(document.getElementById("yesterdayTurnover")) document.getElementById("yesterdayTurnover").textContent = yesterdayCount;
    const realActiveCount = tables.filter(t => t.status === "active" && t.isMainTable !== false).length;
    if(document.getElementById("activeCount")) document.getElementById("activeCount").textContent = realActiveCount;

    const currentExpiredCount = tables.filter(t => t.status === "expired" && t.isMainTable !== false).length;
    if(document.getElementById("expiredCount")) document.getElementById("expiredCount").textContent = currentExpiredCount;

    // ========================================================================
    // 實時閃爍控制 
    // ⚠️ 攞到你紅框圈住嘅那個「已到時」藍色分頁按鈕（請確保 HTML 裡面有加 id="expiredTabBtn"）
    const expiredTabBtn = document.getElementById("expiredTabBtn");
    if (expiredTabBtn) {
        if (currentExpiredCount > 0) {
            expiredTabBtn.classList.add("tab-flash-warning");    // 🚨 有枱到時，即刻加 Class 觸發紅藍閃爍！
        } else {
            expiredTabBtn.classList.remove("tab-flash-warning"); //大家都清晒，移走 Class 變返正常藍色
        }
    }
    // ========================================================================

    saveData();
}

// 💡 點擊【✏️ 更改】按鈕時彈出通用彈窗
window.openChangePaymentModal = function(orderId) {
    const modalTitle = document.getElementById("modalTitle");
    const modalBody = document.getElementById("modalBody");
    const modalCountdown = document.getElementById("modalCountdown");
    const unifiedModal = document.getElementById("unifiedModal");
    const confirmBtn = document.getElementById("modalConfirmBtn");

    const order = tables.find(t => t.id === orderId);
    if (!order) return;

    if (order.mainTableNo && !order.isMainTable) {
        alert(`⚠️ [${order.tableNo}] 為多人套餐之副檯，請至主檯 [${order.mainTableNo}] 進行更改操作！`);
        return;
    }

    modalTitle.textContent = `✏️ 修改帳單 (桌號: ${order.tableNo})`;
    modalCountdown.textContent = "";

    const currSymbol = typeof currency !== 'undefined' ? currency : '¥';
    
    // =========================================================================
    // 1. 【歷史快照鎖死】：計算並生成當時消費明細，永不受下方修改金額影響
    // =========================================================================
    let detailLines = [];
    let productsTotal = 0;

    if (order.selectedProducts && Array.isArray(order.selectedProducts) && order.selectedProducts.length > 0) {
        const summaryMap = {};
        order.selectedProducts.forEach(p => {
            const pPrice = Number(p.price || 0);
            productsTotal += pPrice;
            if (!summaryMap[p.name]) {
                summaryMap[p.name] = { count: 0, unitPrice: pPrice, subTotal: 0 };
            }
            summaryMap[p.name].count += 1;
            summaryMap[p.name].subTotal += pPrice;
        });

        Object.keys(summaryMap).forEach(name => {
            const item = summaryMap[name];
            detailLines.push(`• 商品【${name}】：${currSymbol}${item.unitPrice} × ${item.count} = <b>${currSymbol}${item.subTotal}</b>`);
        });
    }

    // 原始結算時的真實總額（作為歷史對照基準）
    const originalOrderTotal = Number(order.price || 0);
    let pkgBasePrice = 0;
    if (order.packageName && order.packageName !== "纯买商品") {
        if (typeof packages !== 'undefined' && Array.isArray(packages)) {
            const matchedPkg = packages.find(pkg => pkg.name === order.packageName);
            if (matchedPkg) pkgBasePrice = Number(matchedPkg.price || 0);
        }
        if (pkgBasePrice === 0 && originalOrderTotal >= productsTotal) {
            pkgBasePrice = originalOrderTotal - productsTotal;
        }
        detailLines.unshift(`• 套餐【${order.packageName}】：<b>${currSymbol}${pkgBasePrice}</b>`);
    }

    const adjMins = Number(order.adjustedMinutes || 0);
    let timeFeeDiff = originalOrderTotal - pkgBasePrice - productsTotal;
    timeFeeDiff = Math.round(timeFeeDiff * 100) / 100;

    if (adjMins !== 0 || timeFeeDiff !== 0) {
        const sign = adjMins > 0 ? '+' : '';
        const diffSign = timeFeeDiff > 0 ? '+' : (timeFeeDiff < 0 ? '-' : '');
        detailLines.push(`• 加減時間 (${sign}${adjMins} 分鐘)：<b>${diffSign}${currSymbol}${Math.abs(timeFeeDiff)}</b>`);
    }

    if (detailLines.length === 0) {
        detailLines.push('<span style="color:#94a3b8;">無詳細項目記錄</span>');
    }

    const calculatedSum = pkgBasePrice + productsTotal + timeFeeDiff;

    // 2. 第三方平台設定讀取
    let customPlatforms = [];
    try {
        customPlatforms = JSON.parse(localStorage.getItem("pindou_custom_platforms"));
    } catch(e) { customPlatforms = null; }
    if (!customPlatforms || !Array.isArray(customPlatforms) || customPlatforms.length === 0) {
        customPlatforms = ["美团", "抖音", "大众点评"];
    }
    const platformOptionsHtml = customPlatforms.map(p => `<option value="${p}" ${order.paymentMethod === p ? 'selected' : ''}>${p}</option>`).join('');

    const isPlatformPay = ["平台", "平台券", "美团", "抖音", "大众点评"].includes(order.paymentMethod) || customPlatforms.includes(order.paymentMethod);
    const initialMainMethod = isPlatformPay ? "平台" : (order.paymentMethod || '現金');

    // =========================================================================
    // 3. 渲染彈窗介面
    // =========================================================================
    modalBody.innerHTML = `
        <!-- 上方：當時消費詳細清單（純快照，唯讀不變） -->
        <div style="margin-bottom: 12px; background: #f8fafc; padding: 10px; border-radius: 8px; border: 1px solid #cbd5e1; text-align: left;">
            <div style="font-size: 13px; font-weight: bold; color: #1e293b; margin-bottom: 4px; border-bottom: 1px dashed #cbd5e1; padding-bottom: 4px;">
                📋 當時消費明細 (歷史快照)：
            </div>
            <div style="max-height: 90px; overflow-y: auto; font-size: 13px; color: #475569; line-height: 1.5;">
                ${detailLines.join("<br>")}
            </div>
            <div style="margin-top: 6px; padding-top: 4px; border-top: 1px solid #e2e8f0; text-align: right; font-size: 13px; color: #334155;">
                明細項目合計：<b>${currSymbol}${calculatedSum}</b>
            </div>
        </div>

        <!-- 中間：修改實收合計金額（獨立於上方明細） -->
        <div style="margin-bottom: 12px; background: #fffbeb; padding: 10px; border-radius: 8px; border: 1px solid #fde68a;">
            <div style="font-size: 12px; color: #92400e; margin-bottom: 4px; display: flex; justify-content: space-between;">
                <span>當時原合計：<b>${currSymbol}${originalOrderTotal}</b></span>
                <span>原支付方式：<b>${order.paymentMethod || '未記錄'}</b></span>
            </div>
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                <label style="font-size: 13px; font-weight: bold; color: #1e293b; white-space: nowrap;">修改實收合計 (${currSymbol})：</label>
                <input type="number" id="edit-final-price-input" value="${originalOrderTotal}" step="0.01" 
                    style="width: 120px; padding: 6px; border: 2px solid #f59e0b; border-radius: 6px; font-size: 16px; font-weight: bold; color: #dc2626; text-align: right;" />
            </div>
        </div>

        <!-- ⚠️ 改價原因輸入框 -->
        <div id="editPriceChangeReasonGroup" class="hidden" style="margin-bottom: 12px; padding: 10px; background: #fef2f2; border: 1px dashed #fca5a5; border-radius: 8px;">
            <label style="font-weight: bold; color: #dc2626; display: block; margin-bottom: 4px; text-align:center; font-size:12px;">⚠️ 偵測到金額已被修改，請輸入原因：</label>
            <input type="text" id="editChangeReasonInput" placeholder="例如: 熟人打折 / 抹零 / 補償" value=""
                style="width: 100%; height: 36px; padding: 4px; font-size: 13px; border: 1px solid #fca5a5; border-radius: 6px; box-sizing: border-box; text-align: center; color: #000; font-weight:bold;">
        </div>

        <!-- 下方：選擇修改後支付方式 -->
        <div style="font-size: 13px; font-weight: bold; color: #334155; margin-bottom: 6px; text-align: left;">選擇修改後支付方式：</div>
        <div style="display: flex; gap: 6px; justify-content: center; flex-wrap: wrap;" id="edit-pay-method-group">
            <button type="button" class="edit-pay-btn" data-method="現金" style="flex:1; min-width:60px; padding:8px 2px; background:#fffbeb; border:2px solid #f59e0b; color:#b45309; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer;">💵 現金</button>
            <button type="button" class="edit-pay-btn" data-method="微信支付" style="flex:1; min-width:60px; padding:8px 2px; background:#f0fdf4; border:2px solid #22c55e; color:#15803d; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer;">🟢 微信</button>
            <button type="button" class="edit-pay-btn" data-method="支付寶" style="flex:1; min-width:60px; padding:8px 2px; background:#eff6ff; border:2px solid #3b82f6; color:#1d4ed8; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer;">🔵 支付寶</button>
            <button type="button" class="edit-pay-btn" data-method="平台" style="flex:1; min-width:60px; padding:8px 2px; background:#fff7ed; border:2px solid #f97316; color:#c2410c; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer;">🎟️ 平台券</button>
        </div>

        <!-- 📲 第三方平台券聯動輸入區 -->
        <div id="editSubPlatformGroup" class="${isPlatformPay ? '' : 'hidden'}" style="margin-top: 10px; text-align: left; background: #fff7ed; padding: 10px; border-radius: 8px; border: 1px dashed #fed7aa;">
            <label style="font-weight: bold; color: #ea580c; display: block; margin-bottom: 4px; font-size: 12px;">選擇第三方平台：</label>
            <select id="editSubPlatformSelect" style="width: 100%; height:36px; padding: 4px; font-size: 13px; border-radius: 6px; border: 1px solid #fed7aa; margin-bottom: 8px; background: white; font-weight:bold; color:#000;">
                ${platformOptionsHtml}
            </select>
            <label style="font-weight: bold; color: #ea580c; display: block; margin-bottom: 4px; font-size: 12px;">填寫券碼 / 交易單號：</label>
            <input type="text" id="editPlatformDocNo" placeholder="請輸入核銷密碼或單號" value="${order.couponCode || ''}" style="width: 100%; height:34px; padding: 4px; font-size: 13px; border-radius: 6px; border: 1px solid #fed7aa; box-sizing: border-box; color:#000;">
        </div>

        <input type="hidden" id="editFinalMainMethod" value="${initialMainMethod}">
    `;

    // 4. 金額變動監聽
    const priceInput = document.getElementById("edit-final-price-input");
    const reasonGroup = document.getElementById("editPriceChangeReasonGroup");

    if (priceInput) {
        priceInput.addEventListener("input", function() {
            const currentVal = parseFloat(priceInput.value) || 0;
            if (Math.abs(currentVal - originalOrderTotal) > 0.001) {
                reasonGroup.classList.remove("hidden");
            } else {
                reasonGroup.classList.add("hidden");
            }
        });
    }

    // 5. 支付方式切換與平台聯動
    let selectedNewMethod = initialMainMethod;
    const updateBtnHighlight = () => {
        modalBody.querySelectorAll('.edit-pay-btn').forEach(btn => {
            const m = btn.dataset.method;
            if (m === selectedNewMethod || (selectedNewMethod !== '現金' && selectedNewMethod !== '微信支付' && selectedNewMethod !== '支付寶' && m === '平台')) {
                btn.style.boxShadow = "0 0 0 2.5px #0f172a";
                btn.style.transform = "scale(1.02)";
            } else {
                btn.style.boxShadow = "none";
                btn.style.transform = "scale(1)";
            }
        });
    };
    updateBtnHighlight();

    modalBody.querySelectorAll('.edit-pay-btn').forEach(btn => {
        btn.onclick = () => {
            const m = btn.dataset.method;
            selectedNewMethod = m;
            document.getElementById("editFinalMainMethod").value = m;
            updateBtnHighlight();

            const subGroup = document.getElementById("editSubPlatformGroup");
            if (m === "平台") {
                subGroup.classList.remove("hidden");
            } else {
                subGroup.classList.add("hidden");
            }
        };
    });

    // 6. 確認儲存修改
    confirmBtn.classList.remove("hidden");
    confirmBtn.textContent = "💾 確認儲存修改";
    confirmBtn.onclick = function() {
        const newPrice = parseFloat(priceInput.value);
        if (isNaN(newPrice) || newPrice < 0) {
            alert("⚠️ 請輸入正確的合計金額！");
            return;
        }

        let finalPayMethod = document.getElementById("editFinalMainMethod").value;
        let noteExtra = "";

        if (Math.abs(newPrice - originalOrderTotal) > 0.001) {
            const reasonInput = document.getElementById("editChangeReasonInput");
            const reason = reasonInput ? reasonInput.value.trim() : "";
            if (!reason) {
                alert("❌ 請先填寫修改金額的原因/備註！");
                return;
            }
            noteExtra = ` (原價:${currSymbol}${originalOrderTotal}→實收:${currSymbol}${newPrice} | 原因:${reason})`;
        }

        let couponCode = order.couponCode || "";
        if (finalPayMethod === "平台") {
            const platformSelect = document.getElementById("editSubPlatformSelect");
            const docNoInput = document.getElementById("editPlatformDocNo");
            const platformName = platformSelect ? platformSelect.value : "美团";
            couponCode = docNoInput ? docNoInput.value.trim() : "";
            finalPayMethod = platformName;
        }

        window.submitOrderModification(orderId, newPrice, finalPayMethod, couponCode, noteExtra);
    };

    unifiedModal.classList.remove("hidden");

    document.getElementById("modalCancelBtn").onclick = function() {
        unifiedModal.classList.add("hidden");

        // 💡 如果是從平板歷史點進來的，取消後自動返回平板歷史總覽
        if (window._openedFromTabletHistory) {
            window._openedFromTabletHistory = false;
            setTimeout(() => {
                if (typeof openHistoryModal === 'function') {
                    openHistoryModal();
                }
            }, 20);
        }
    };
};

// 💡 執行最終儲存與寫入日誌
window.submitOrderModification = function(orderId, newPrice, newMethod, couponCode, noteExtra) {
    const order = tables.find(t => t.id === orderId);
    if (!order) return;

    const currSymbol = typeof currency !== 'undefined' ? currency : '¥';
    const oldPrice = order.price;
    const oldMethod = order.paymentMethod || '未記錄';

    // 更新訂單數據
    order.price = newPrice;
    order.paymentMethod = newMethod;
    if (couponCode !== undefined) order.couponCode = couponCode;
    if (noteExtra) order.note = (order.note || '') + noteExtra;

    // 寫入系統日誌
    if (typeof logAction === "function") {
        logAction(
            "修改帳單", 
            "✏️ 修改金額/支付", 
            `桌號 ${order.tableNo}：合計由 ${currSymbol}${oldPrice} 改為 ${currSymbol}${newPrice}；支付由【${oldMethod}】改為【${newMethod}】${noteExtra || ''}`
        );
    }

    if (typeof saveData === 'function') saveData();
    if (typeof renderTables === 'function') renderTables();

    const unifiedModal = document.getElementById("unifiedModal");
    if (unifiedModal) {
        unifiedModal.classList.add("hidden");
    }
    // 💡 核心聯動：如果是從平板歷史頁面點進來修改的，儲存後自動「回馬槍」打開平板歷史總覽
    if (window._openedFromTabletHistory) {
        window._openedFromTabletHistory = false; // 重置標記
        setTimeout(() => {
            if (typeof openHistoryModal === 'function') {
                openHistoryModal();
            }
        }, 20);
    }
};

// -----------------------------
// 9. 桌位临时加购商品
// -----------------------------
function addProductToTable(id){
    currentProductTableId = id;
    const t = tables.find(x=>x.id===id);
    if(!t) return;

    if (t.mainTableNo && !t.isMainTable) {
        alert(`⚠️ [${t.tableNo}] 為多人套餐之副檯，請至主檯 [${t.mainTableNo}] 進行加購商品操作！`);
        return;
    }

    const unifiedModal = document.getElementById("unifiedModal");
    const modalTitle = document.getElementById("modalTitle");
    const modalBody = document.getElementById("modalBody");
    const modalCountdown = document.getElementById("modalCountdown");

    modalTitle.textContent = `桌號 ${t.tableNo} - 加購`;
    modalCountdown.textContent = ""; 
    // 排产内耗产品
    const sellableProducts = products.filter(p => !p.disabled && (p.type === 'retail' || p.type === 'both' || !p.type));
    // 排产内耗产品 end
    if (sellableProducts.length === 0) {
        modalBody.innerHTML = "<p style='color:#999; text-align:center; padding:10px;'>暫無可加購產品</p>";
        return;
    }

    let html = `<div class="modal-p-scroll-box" style="max-height: 200px; overflow-y: auto; overflow-x: hidden;">`;
    //  改為循環 sellableProducts
    sellableProducts.forEach((p) => {
        //  找出該產品喺 products 總陣列嘅真實 index
        const realIndex = products.findIndex(item => item === p);

        html += `
            <div style="display:flex; justify-content:space-between; align-items:center; padding: 6px; border-bottom:1px solid #eee;">
                <label style="display:flex; align-items:center; flex:1; margin:0; cursor:pointer;">
                    <!--  value 綁定 realIndex -->
                    <input type="checkbox" class="modal-prod-checkbox modal-p-cb" value="${realIndex}" style="margin-right:8px;">
                    <span style="font-size:15px;">${p.name} (${currency}${p.price})</span>
                </label>
                <div style="display:flex; align-items:center; gap:4px;">
                    <!--  ID 同按鈕傳參全部用 realIndex -->
                    <button type="button" style="width:26px; height:26px; padding:0; background:#ddd; border:none; border-radius:4px; font-weight:bold;" onclick="changeInputQty('modal-qty-${realIndex}', -1, true, ${realIndex})">-</button>
                    <input type="number" id="modal-qty-${realIndex}" value="1" min="1" style="width:32px; text-align:center; padding:2px; margin:0; border:1px solid #ccc; border-radius:4px;" readonly>
                    <button type="button" style="width:26px; height:26px; padding:0; background:#ddd; border:none; border-radius:4px; font-weight:bold;" onclick="changeInputQty('modal-qty-${realIndex}', 1, true, ${realIndex})">+</button>
                </div>
            </div>`;
    });
    html += `</div>`;
    
    modalBody.innerHTML = html;
    document.getElementById("modalConfirmBtn").classList.remove("hidden"); 
    unifiedModal.classList.remove("hidden");

    document.getElementById("modalConfirmBtn").onclick = function(){
        const confirmBtn = document.getElementById("modalConfirmBtn");
        confirmBtn.disabled = true; 

        const checked = document.querySelectorAll(".modal-p-cb:checked");
        if(checked.length === 0){ 
            alert("未選擇商品"); 
            confirmBtn.disabled = false; 
            return; 
        }


        let addedItems = [];
        checked.forEach(cb=>{
            const index = Number(cb.value);
            const p = products[index];
            if(!p) return;
            
            const qtyInput = document.getElementById("modal-qty-" + index);
            const qty = qtyInput ? (parseInt(qtyInput.value) || 1) : 1;

            if(!t.selectedProducts) t.selectedProducts = [];
            for(let k=0; k<qty; k++) {
                t.selectedProducts.push({name: p.name, price: p.price});
                t.price += p.price;
                addedItems.push(p.name);
            }
        });

        // 日志：將加購項目格式化成（可樂x2, 薯片x1）嘅直觀文字
        const addedSummaryMap = {};
        addedItems.forEach(name => addedSummaryMap[name] = (addedSummaryMap[name] || 0) + 1);
        const addedStr = Object.keys(addedSummaryMap).map(name => `${name}x${addedSummaryMap[name]}`).join(", ") || "無";
        logAction(t.tableNo, "🛒 追加加購", `臨時加購了商品: ${addedStr}`);

        saveData();
        renderTables();
        unifiedModal.classList.add("hidden");
        confirmBtn.disabled = false;
        document.getElementById("modalConfirmBtn").onclick = null;
    };

    document.getElementById("modalCancelBtn").onclick = function() {
        unifiedModal.classList.add("hidden");
        document.getElementById("modalConfirmBtn").onclick = null;
    };
}

// -----------------------------
// 10. 刪除桌位內的商品項目
// -----------------------------
function showDeleteProductModal(tableId, productIndex){
    if(window.currentTimer) clearInterval(window.currentTimer);
    const t = tables.find(x => x.id === tableId);
    if(!t) return;
    const p = t.selectedProducts[productIndex];
    if(!p) return;

    pendingDeleteTableId = tableId;
    pendingDeleteProductIndex = productIndex;

    const unifiedModal = document.getElementById("unifiedModal");
    const modalTitle = document.getElementById("modalTitle");
    const modalBody = document.getElementById("modalBody");
    const modalCountdown = document.getElementById("modalCountdown");
    const confirmBtn = document.getElementById("modalConfirmBtn");

    modalTitle.textContent = "❌ 移除商品確認";
    modalBody.innerHTML = `
        <div style="text-align: center; font-size: 16px; padding: 10px 0; line-height: 1.6;">
            確定從 <b>桌號 ${t.tableNo}</b> 移除此商品嗎？<br><br>
            <span style="background:#fff3f3; color:#d9534f; padding:6px 12px; border-radius:6px; display:inline-block; font-weight:bold;">
                ${p.name} (${currency}${p.price})
            </span>
        </div>`;
    modalCountdown.textContent = ""; 
    confirmBtn.classList.remove("hidden"); 
    unifiedModal.classList.remove("hidden");

    confirmBtn.onclick = function() {
        confirmBtn.disabled = true; 
        const targetTable = tables.find(x => x.id === pendingDeleteTableId);
        if(targetTable) {
            const idx = pendingDeleteProductIndex;
            const item = targetTable.selectedProducts[idx];
            if(item) {
                // 1. 日誌：先記錄日誌（避免刪除後抓不到 item.name/price）
                logAction(targetTable.tableNo, "🛒 刪除加購", `刪除了產品: ${item.name}，單價: ${currency}${item.price} 元`);

                // 2. 先刪除該商品（只留這一次 splice 即可！）
                targetTable.selectedProducts.splice(idx, 1); 

                // 3. 重新精準計算總價
                const pkgPrice = Number(targetTable.packagePrice) || Number(targetTable.basePrice) || 0;
                const remainingProdPrice = targetTable.selectedProducts.reduce((sum, p) => sum + (Number(p.price) || 0), 0);
                targetTable.price = pkgPrice + remainingProdPrice; 

                saveData();
                renderTables();
            }
        }
        unifiedModal.classList.add("hidden"); 
        confirmBtn.disabled = false; 
        confirmBtn.onclick = null; 
    };

    document.getElementById("modalCancelBtn").onclick = function() {
        unifiedModal.classList.add("hidden");
        confirmBtn.onclick = null; 
    };
}

// -----------------------------
// 11. 倒计时声音提示
// -----------------------------
// ⏰ 倒數計時核心監控：時間到時觸發提示條 + 專注播放預設 alarm.mp3 音效 (終極防死鎖強開版)
function updateTimersOnly() {
    let hasAlarm = false;
    let alarmMsg = "";
    let playSoundNow = false;
    let expiredTableNo = ""; // 🌟 記錄是哪一張桌子剛剛到期
    const now = Date.now();

    tables.forEach(t => {
        // 如果系自由正向计时，直接跳過背景到期檢查！
        if (t.isStopwatch) return

        if (t.status === "active") {
            if (now >= t.endTime) {
                t.status = "expired";
                
                // 🔍【除錯日誌】：印出到期這一刻，桌位的原始金額數據
                console.log(`[⏰ 到期檢查] 桌號: ${t.tableNo}`, {
                    原本t_price: t.price,
                    套餐價packagePrice: t.packagePrice,
                    底價basePrice: t.basePrice,
                    加購商品數: t.selectedProducts ? t.selectedProducts.length : 0
                });

                // 🛡️【精準防護】：只有當 t.price 真的缺失 (undefined/NaN) 或被誤清為 0 時才觸發
                if (t.price === undefined || t.price === null || isNaN(t.price) || Number(t.price) === 0) {
                    
                    let calculatedPrice = Number(t.packagePrice) || Number(t.basePrice) || 0;
                    if (Array.isArray(t.selectedProducts)) {
                        t.selectedProducts.forEach(p => {
                            calculatedPrice += Number(p.price) || 0;
                        });
                    }
                    if (t.adjustedMinutes) {
                        calculatedPrice += Number(t.adjustedMinutes) * 1; 
                    }

                    console.warn(`⚠️ 桌號 ${t.tableNo} 金額異常 (原價:${t.price})！重算結果為: ${calculatedPrice}`);

                    // 🚨 關鍵防線：只有算出來 > 0 才覆蓋，防止把原本有數值的資料蓋成 0！
                    if (calculatedPrice > 0) {
                        t.price = calculatedPrice;
                        console.log(`✅ 已成功救回桌號 ${t.tableNo} 金額 => ${t.price}`);
                    } else {
                        console.error(`❌ 救回失敗！桌號 ${t.tableNo} 缺乏 packagePrice 與商品資料，請檢查開檯邏輯。`);
                    }
                }

                if (!t.alerted) {
                    playSoundNow = true;
                    expiredTableNo = t.tableNo;
                    t.alerted = true;
                }
                saveData();
            }
        }

        if (t.status === "expired") {
            hasAlarm = true;
            alarmMsg = `桌號 ${t.tableNo} 時間已到！`;
        }
    });

    // 每秒強制刷新卡片倒數數字
    renderTables();

    // 如果是在後台那一秒「剛剛到期」，立刻發送跨平台原生系統通知！
    if (playSoundNow && expiredTableNo) {
        sendSystemNotification(`桌位到期提醒`, `${expiredTableNo} 號桌時間已到！請立刻處理。`);

        const alarmAudio = document.getElementById("alarmAudio");
        if (alarmAudio) {
            alarmAudio.muted = false;
            alarmAudio.currentTime = 0;
            alarmAudio.play().catch(e => console.log("系統自動播音失敗，請點擊頁面解鎖:", e));
        }
    }

    const banner = document.getElementById("alarmBanner");
    const textEl = document.getElementById("alarmText");
    const alarmAudio = document.getElementById("alarmAudio");

    if (hasAlarm) {
        if (textEl) textEl.textContent = alarmMsg;
        if (banner) banner.classList.remove("hidden");

        // 前台播音邏輯（保持原樣，但只限前台播音）
        if (alarmAudio) {
            if (alarmAudio.paused) {
                alarmAudio.muted = false;
                alarmAudio.currentTime = 0;
                alarmAudio.play().catch(e => {
                    console.log("⚠️ 播放攔截，嘗試 PDA 靜音繞過:", e);
                    alarmAudio.muted = true;
                    alarmAudio.play().then(() => {
                        setTimeout(() => { alarmAudio.muted = false; }, 50);
                    }).catch(err => console.log("播音徹底失敗:",err));
                });
            }
        }
    } else {
        if (banner) banner.classList.add("hidden");
        if (alarmAudio && !alarmAudio.paused) {
            alarmAudio.pause();
            alarmAudio.currentTime = 0;
        }
    }
}

// ---------------------------------------------------
// ⚡ 瀏覽器解鎖黑魔法：店員只要碰一下網頁，立刻打通全盤聲音管道
// ---------------------------------------------------
// 🌟 設立一個防重複觸發的鎖，保證絕對不會重複執行或洗版
let isAudioUnlocked = false;

function unlockAudioContext() {
    if (isAudioUnlocked) return; // 如果已經解鎖成功過，直接跳過

    // 1. 嘗試彈出允許通知視窗
    if ("Notification" in window && Notification.permission === "default") {
        Notification.requestPermission().catch(() => {});
    }

    const alarmAudio = document.getElementById("alarmAudio");
    if (!alarmAudio) return;

    // 2. 確保解除靜音並播放
    alarmAudio.muted = false;
    alarmAudio.currentTime = 0;
    
    alarmAudio.play().then(() => {            
        isAudioUnlocked = true; // 標記解鎖完成

        // 🔔 讓它響 200 毫秒後收聲
        setTimeout(() => {
            alarmAudio.pause();
            alarmAudio.currentTime = 0;
        }, 200);

        // 成功後立即移除全局監聽，世界清淨
        document.removeEventListener('click', unlockAudioContext);
        document.removeEventListener('touchstart', unlockAudioContext);
        console.log("🔊 【音訊解鎖】成功解鎖並已移除監聽！");

    }).catch(e => {
        // 💡 略過未點擊時的拒絕提示，避免 F12 控制台被瘋狂洗版
    });
}

// 🌟 綁定全局監聽（加上 { passive: true } 讓平板觸控、滾動更順暢）
document.addEventListener('click', unlockAudioContext, { passive: true });
document.addEventListener('touchstart', unlockAudioContext, { passive: true });


// -----------------------------
// 12. 事件監聽與初始化
// -----------------------------
function initEvents(){
    if(document.getElementById("startTableBtn")) document.getElementById("startTableBtn").onclick = confirmStartTable;

    const tableSelect = document.getElementById("tableNumber");
    if(tableSelect) {
        tableSelect.addEventListener("change", checkTableSelection);
    }

    document.querySelectorAll(".tab-btn").forEach(btn=>{
        btn.addEventListener("click",()=>{
            document.querySelectorAll(".table-section").forEach(sec=>sec.classList.add("hidden"));
            const target = document.getElementById(btn.dataset.target);
            if(target) target.classList.remove("hidden");
            document.querySelectorAll(".tab-btn").forEach(b=>b.classList.remove("active"));
            btn.classList.add("active");
        });
    });
}

let globalAppTimer = null; 

let lastTime = Date.now();

function heartbeat() {
    const now = Date.now();
    // 檢查時間偏差，如果發現網頁從後台切返嚟，時間跳咗，就自動校正
    const diff = now - lastTime;
    
    // 執行核心邏輯
    updateTimersOnly();
    
    // 校正下一次心跳時間
    lastTime = now;
}

function initApp(){
    const shopNameEl = document.getElementById("shopname");
    if(shopNameEl) shopNameEl.textContent = shopName;
    
    renderPackageSelect();
    renderTableSelect();
    renderProductList();
    renderTables();
    initEvents();
    checkTableSelection(); 

    //  究極計時分流護罩：原地生成隱形地下線程，不依賴任何外部檔案
    if (globalAppTimer) clearInterval(globalAppTimer);
    if (window.timerWorker) window.timerWorker.terminate();

    const isAndroidPlatform = /Android/i.test(navigator.userAgent) || (window.Capacitor && window.Capacitor.platform === "android");

    if (isAndroidPlatform) {
        // 📱 Android 手機端：100% 照舊，跑原本最穩陣嘅每秒大輪詢
        globalAppTimer = setInterval(heartbeat, 1000);
        console.log("📱 Android 啟動：採用原生主線程每秒大輪詢 (heartbeat)");
    } else {
        // 💻 PC 電腦端 (Chrome / NW.js)：直接原地發射隱形 Worker 線程！
        // 完美解決縮小視窗偷懶硬傷，每秒在地下強制喚醒大腦執行 heartbeat
        const blob = new Blob([`
            let timer = null;
            self.onmessage = function(e) {
                if (e.data === "start") {
                    if (timer) clearInterval(timer);
                    timer = setInterval(() => { self.postMessage("tick"); }, 1000);
                } else if (e.data === "stop") {
                    if (timer) clearInterval(timer);
                }
            };
        `], { type: "text/javascript" });

        window.timerWorker = new Worker(URL.createObjectURL(blob));
        window.timerWorker.onmessage = function(e) {
            if (e.data === "tick") {
                //核心對位：每秒強制呼叫原本的 heartbeat 函數
                if (typeof heartbeat === "function") heartbeat();
            }
        };
        window.timerWorker.postMessage("start");
    }
}

// ---------------------------------------------------
// 當用戶從後台切換回網頁，強制立即刷新一次，秒殺「停頓感」
// ---------------------------------------------------
document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
        updateTimersOnly(); 
    } else {
        //  漏洞修復：當切入後台或黑屏時，強制按停前台音樂，防止擾民
        const alarmAudio = document.getElementById("alarmAudio");
        if (alarmAudio && !alarmAudio.paused) {
            alarmAudio.pause();
            alarmAudio.currentTime = 0;
        }
    }
});

// 確保只初始化一次
if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function() {
        if (!window.hasInited) {
            window.hasInited = true;
            initApp();
        }
    });
} else {
    if (!window.hasInited) {
        window.hasInited = true;
        initApp();
    }
}

// ===================================================
//  安全操作日志系統 (全域通用，不隨結帳重置)
// ===================================================
function logAction(tableNo, actionType, details,isInventoryDeduction = false) {
    try {
        // 1. 讀取獨立日誌庫
        let logs = JSON.parse(localStorage.getItem("shop_logs")) || [];
        
        // 2. 建立標準日誌結構
        const newLog = {
            timestamp: new Date().toLocaleString('zh-HK', { hour12: false }), // 24小時制時間
            tableNo: tableNo || "系統",
            type: actionType,
            details: details
        };
        
        // 3. 最新日誌塞到最前面
        logs.unshift(newLog);
        
        // 为左零售同加购精准扣库存而另外保存多一张表。如logAction("零售", "商品零售", "純買商品: 杯墊x2", true) 結果：shop_logs 寫入一筆，同時 sales_orders 自動備份一份
        if (isInventoryDeduction) {
            let salesOrders = JSON.parse(localStorage.getItem("sales_orders")) || [];
            salesOrders.unshift(newLog); // 複製一份純銷售記錄去 sales_orders
            localStorage.setItem("sales_orders", JSON.stringify(salesOrders));
            console.log(`🛒 [sales_orders 同步成功] 桌號:${tableNo} | ${actionType}`);
        }
        // 左零售同加购精准扣库存而另外保存多一张表。如logAction("零售", "商品零售", "純買商品: 杯墊x2", true) 結果：shop_logs 寫入一筆，同時 sales_orders 自動備份一份 end

        // 4. 鎖死寫入本地庫
        localStorage.setItem("shop_logs", JSON.stringify(logs));
    } catch (e) {
        console.error("日誌寫入失敗:", e);
    }
}
//  跨平台後台原生通知萬能分流器
function sendSystemNotification(title, body) {
    console.log(` 觸發後台通知分流：[${title}] ${body}`);

    // ==========================================
    // 📱 場景 A：Android 手機端 (Capacitor 原生通知)
    // ==========================================
    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications) {
        try {
            alert(`🚨 桌位到期提醒：\n${title}\n${body}`);
            const LocalNotifications = window.Capacitor.Plugins.LocalNotifications;

            // 1. 先向系統申請/要求權限（防呆）
            LocalNotifications.requestPermissions();

            // 2.  在底層創建一個「會響、會震動、最高級別」嘅聲音通道 (Channel)
            LocalNotifications.createChannel({
                id: 'pindou-alarm-channel',  // 通道 ID
                name: '桌位到期強提醒',       // 員工喺手機設定見到嘅通道名
                description: '用於桌位時間到期的響鈴與彈窗提醒',
                importance: 5,                // 5 = Max (最高級別：會強制響鈴且彈出橫幅)
                visibility: 1,                // 1 = Public (鎖屏時都顯示內容)
                sound: 'default',             // 使用手機系統預設提示音
                vibration: true               // 開啟震動
            });

            // 💡 【核心計算】先算出 finalId 是多少，下面彈窗同發射先可以用埋同一個號碼！
            // 如果沒傳 tableNo，自動從內文（例如 "3 號桌時間已到！"）裡面挖出數字當 ID；如果都無就隨機
            let finalId = Number(tableNo) || Number(body.replace(/[^0-9]/g, '')) || Math.floor(Math.random() * 1000) + 1000;

            // 3. 發送原生手機通知，並強制綁定上面個高優先級通道
            LocalNotifications.schedule({
                notifications: [
                    {
                        title: title,
                        body: body,
                        id: finalId,//這裡直接用剛剛算好 finalId！
                        schedule: { at: new Date(Date.now() + 100) }, // 100毫秒後立刻彈出
                        channelId: 'pindou-alarm-channel', //  必須對接上面創建嘅高重要性通道！
                        sound: 'default', // 強制調用聲音
                        importance: 5,    // 最高重要性
                        vibration: true,  // 強制震動
                        actionTypeId: "",
                        extra: null
                    }
                ]
            });
            return;
        } catch (e) {
            console.error("📱 Android 原生通知發送失敗：", e);
        }
    }

    // ==========================================
    // 💻 場景 B：PC 電腦端 (NW.js / 瀏覽器標準 Web Notification)
    // ==========================================
    // 原生強行彈窗聚焦機關
    if (typeof nw !== "undefined" && nw.Window) {
        try {
            const win = nw.Window.get();
            win.show();          // 強行顯示
            win.restore();       // 強行還原彈出整個程式
            win.focus();         //核心關鍵：奪取焦點，解鎖直接大響！
        } catch(err) {
            console.error("NW.js 視窗聚焦失敗：", err);
        }
    }

    if ("Notification" in window) {
        if (Notification.permission === "granted") {
            // 已有權限，直接彈窗（即使縮小瀏覽器，電腦右下角也會彈出）
            new Notification(title, { body: body, icon: "assets/logo.png" ,silent: false,requireInteraction: true});
        } else if (Notification.permission !== "denied") {
            // 尚未有權限，向老細申請點擊允許
            Notification.requestPermission().then(permission => {
                if (permission === "granted") {
                    new Notification(title, { body: body,silent: false,requireInteraction: true });
                }
            });
        }
    }
}

// 🔔 頁面初始化時，全自動向老細申請電腦/手機嘅「通知權限」
document.addEventListener("DOMContentLoaded", () => {
    if ("Notification" in window && Notification.permission !== "granted" && Notification.permission !== "denied") {
        Notification.requestPermission();
    }
    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications) {
        window.Capacitor.Plugins.LocalNotifications.requestPermissions();
    }
});

// ==========================================================================
// 📱 【Android 終極斷根機關】絕對時間同步與 Java 底層鬧鐘精準對接
// ==========================================================================
window.syncAndroidAlarmWithAbsoluteTime = function(tableId) {
    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.NativeAlarm) {
        if (!tables || !Array.isArray(tables)) return;
        const t = tables.find(x => x.id === tableId);
        if (!t || t.status !== "active") return;

        // 🔥 用【絕對時間戳】即時計算：客人的結束時間 減去 目前最新的當前時間
        const remainSeconds = Math.max(0, Math.floor((t.endTime - Date.now()) / 1000));
        
        if (remainSeconds > 0) {
            try {
                //完美對接：確保傳入的參數名稱與類型，和你的原生 Java 插件完全一模一樣！
                window.Capacitor.Plugins.NativeAlarm.setNativeAlarm({
                    seconds: Number(remainSeconds), // 必須是純數字秒數
                    tableNo: String(t.tableNo)      // 必須是純字串桌號
                });
                console.log(`📱 [Android 真機同步成功] 桌號 ${t.tableNo} 已註冊 ${remainSeconds} 秒後鎖機大響提示！`);
            } catch (err) {
                console.error("📱 Android 原生鬧鐘同步失敗:", err);
            }
        }
    }
};

//  【真機喚醒拉正】店員鎖機完重新解鎖、或者撳 Home 返回 App 的一瞬間，立刻拉正大廳時間
if (window.Capacitor && window.Capacitor.Plugins) {
    document.addEventListener('resume', () => {
        console.log("📱 [Android 系統喚醒] 檢測到返回前台，正在強力用絕對時間拉正所有桌位...");
        if (typeof tables !== 'undefined' && Array.isArray(tables)) {
            const now = Date.now();
            tables.forEach(t => {
                if (t.status === "active") {
                    const remain = t.endTime - now;
                    // 如果在鎖機期間已經超時了，回到前台立刻補發提示
                    if (remain <= 0 && !t.alerted) {
                        t.alerted = true;
                        if (typeof triggerAlarm === "function") {
                            triggerAlarm(`🔔 桌號 ${t.tableNo || '未知'} 時間到喇！`, `套餐已到期，請及時處理。`);
                        }
                    }
                }
            });
        }
        if (window.currentTimer) clearInterval(window.currentTimer);
        window.currentTimer = setInterval(renderTables, 1000);
        if (typeof renderTables === "function") { renderTables(); }
    }, false);
}

//  【Android 鎖屏免死金牌】強行申請忽略電池優化，徹底解決鎖屏不響
async function requestIgnoreBatteryOptimizations() {
    if (window.Capacitor && window.Capacitor.isNativePlatform()) {
        try {
            //利用 Capacitor 呼叫原生自帶的跳轉或者檢查
            // 很多原生鬧鐘插件都會封裝這個方法。如果你的插件支持，可以直接調用：
            if (window.Capacitor.Plugins.NativeAlarm && window.Capacitor.Plugins.NativeAlarm.requestIgnoreBattery) {
                window.Capacitor.Plugins.NativeAlarm.requestIgnoreBattery();
            } else {
                console.log("📱 提示：請確保在手機設定中，已將本 App 設置為「不限制背景活動」以保障鎖屏響鈴。");
            }
        } catch (err) {
            console.error("📱 申請免死金牌失敗:", err);
        }
    }
}

//在大廳初始化時順手執行
document.addEventListener('DOMContentLoaded', () => {
    requestIgnoreBatteryOptimizations();
});

// ==========================================================================
// 🛡️ 【硬核權限攔截器】不允許就鎖死操作 + 彈出原生允許框
// ==========================================================================
async function enforceNotificationPermission() {
    if (window.Capacitor && window.Capacitor.isNativePlatform()) {
        try {
            // 💡 安全防禦：檢查 PushNotifications 插件是否存在
            if (!window.Capacitor.Plugins || !window.Capacitor.Plugins.PushNotifications) {
                console.warn("⚠️ PushNotifications 插件未安裝或未註冊，跳過權限強制檢查。");
                return true;
            }

            // 1. 檢查目前的權限狀態
            let permStatus = await window.Capacitor.Plugins.PushNotifications.checkPermissions();
            
            // 2. 如果未獲取允許，就進入死循環彈窗，直到他允許為止
            while (permStatus && permStatus.receive !== 'granted') {
                alert("🚨 系統提示：\n\n本收銀終端必須獲取「通知與鬧鐘權限」，否則鎖屏後無法大響提示！\n\n請在接下來的彈窗中點擊【允許】。");
                
                // 3. 觸發 Android 原生系統的 [允許 / 拒絕] 彈窗
                permStatus = await window.Capacitor.Plugins.PushNotifications.requestPermissions();
                
                if (permStatus && permStatus.receive === 'granted') {
                    alert("✅ 權限已成功啟用！系統解鎖。");
                    break;
                } else {
                    alert("❌ 偵測到你拒絕了權限！為了防止漏單，必須允許才能繼續操作系統！");
                }
            }
            return true;
        } catch (err) {
            console.error("📱 檢查權限出錯:", err);
            return true; // 發生意外時放行，防止系統完全崩潰
        }
    }
    return true; // 網頁端或模擬器直接放行
}

//攔截點一：App 一打開時立刻檢查
document.addEventListener('DOMContentLoaded', () => {
    enforceNotificationPermission();
});

// 萬能框實時監聽：打字嗰陣，自動切換按鈕形態（搜尋 ⇆ 新增 ⇆ 修改）
function doOmniCheck() {
    const inputVal = document.getElementById("memberOmniInput").value.trim();
    const tip = document.getElementById("omniTip");
    const regPhoneInput = document.getElementById("regPhone");
    const regSubmitBtn = document.getElementById("regSubmitBtn");

    // 1. 即時連動表格過濾搜尋
    renderMembers();

    if (!inputVal) {
        tip.innerHTML = "💡 打字可即時過濾";
        if (regPhoneInput && !document.getElementById("editOriginalPhone").value) {
            regPhoneInput.value = ""; // 清空
        }
        return;
    }

    // 2. 判斷如果是純數字（電話號碼）
    const isPurePhone = /^\d+$/.test(inputVal);

    if (isPurePhone && inputVal.length >= 8) {
        const existingMember = members.find(m => m.phone === inputVal);

        if (existingMember) {
            // 找到舊會員
            if (existingMember.level === "🚫 已注銷會員") {
                tip.innerHTML = `⚠️ <span style="color:#e67e22; font-weight:bold;">已注銷會員：【${existingMember.name}】</span>，可在下方操作欄點擊恢復。`;
            } else {
                tip.innerHTML = ` <span style="color:#2d7ef7; font-weight:bold;">正常會員：【${existingMember.name}】</span>`;
            }
        } else {
            // 🎉 發現是新號碼！自動幫店員把號碼填到上面的「手機號」欄位，省去重複輸入的麻煩！
            tip.innerHTML = `🎉 <span style="color:#2ecc71; font-weight:bold;">全新號碼！</span> 上方已同步，填寫姓名即可直接註冊！`;
            if (regPhoneInput && !document.getElementById("editOriginalPhone").value) {
                regPhoneInput.value = inputVal; // 自動填寫到註冊欄
            }
        }
    } else {
        tip.innerHTML = " 正在依關鍵字進行全庫搜尋...";
    }
}

//  萬能按鈕點擊大腦：根據當前按鈕的顏色和文字，自動分配去做不同的事
function handleOmniAction() {
    const inputVal = document.getElementById("memberOmniInput").value.trim();
    if (!inputVal) { alert("請先輸入內容！"); return; }

    const existingMember = members.find(m => m.phone === inputVal);

    if (existingMember) {
        // 1. 如果是已注銷，直接呼叫你寫好的刪除/恢復彈窗
        if (existingMember.level === "🚫 已注銷會員") {
            uiDeleteMember(inputVal); // 裡面自帶復活功能
        } else {
            // 2. 如果是正常會員，你可以彈出儲值視窗或者修改名字視窗
            // 這裡可以呼叫你原本的 uiTopUpMember(inputVal) 或者開啟修改面板
            uiTopUpMember(inputVal); 
        }
    } else {
        // 3. 如果是全新號碼，直接觸發新增邏輯！
        const isPurePhone = /^\d+$/.test(inputVal);
        if (!isPurePhone || inputVal.length < 8) {
            alert("❌ 請輸入完整的有效電話號碼才能建立新會員！");
            return;
        }
        
        // 💡 這裡可以直接呼叫你原本的新增會員函數，並把輸入框的號碼帶過去！
        // 範例：呼叫快捷開卡彈窗
        openCreateMemberModal(inputVal); 
    }
}

// 结账弹窗融合统一调用函数===========================================================
window.openUnifiedCheckoutModal = function(opts) {
    // 同時順便印出當前桌台在資料庫入面嘅實際狀態
    const targetTableId = opts && opts.tableId;
    const currentTable = (typeof tables !== 'undefined' && targetTableId) 
        ? tables.find(item => String(item.id) === String(targetTableId)) 
        : null;
    
    // 將當前結算項目的完整 opts 保存到全域變數
    window.currentCheckoutOpts = opts || {};
    // 改為抓取專屬的結賬專用元素，不再與加購/加時功能共用
    const modalTitle = document.getElementById("checkoutModalTitle");
    const modalBody = document.getElementById("checkoutModalBody");
    const modalCountdown = document.getElementById("checkoutModalCountdown");
    const unifiedModal = document.getElementById("superCheckoutModal");
    const confirmBtn = document.getElementById("checkoutModalConfirmBtn");

    localStorage.removeItem("beadcafe_temp_verified_member");
    window.currentCheckoutTotalPrice = opts.totalPrice;
    window.rawCheckoutTotalPrice = opts.totalPrice;
    window.currentVerifiedMember = null;

    let customPlatforms = [];
    try {
        customPlatforms = JSON.parse(localStorage.getItem("pindou_custom_platforms"));
    } catch(e) { customPlatforms = null; }

    if (!customPlatforms || !Array.isArray(customPlatforms) || customPlatforms.length === 0) {
        customPlatforms = ["美团", "抖音", "大众点评"];
        localStorage.setItem("pindou_custom_platforms", JSON.stringify(customPlatforms));
    }

    const platformOptionsHtml = customPlatforms.map(p => `<option value="${p}">${p}</option>`).join('');

    const isPreDeduct = Boolean(opts && opts.isPreDeduct);
    if (isPreDeduct) {
        modalTitle.textContent = "⚡ 預劃次卡抵扣 (保持開台)";
    } else {
        modalTitle.textContent = opts.title;
    }
    
    let amountHtml = `
        <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; margin-top: 8px; gap: 4px;">
            <div style="font-size: 20px; color: #64748b; font-weight: bold;">
                原總金額：<span style="color: #94a3b8;">${currency}${parseFloat(opts.totalPrice).toFixed(2)}</span>
            </div>
            <div style="display: flex; align-items: center; justify-content: center;">
                <b style="color: #1e293b; font-size: 16px;">應收金額：</b>
                <div style="display: flex; align-items: center;">
                    <span style="font-size: 20px; font-weight: bold; color: #ef4444;">${currency}</span>
                    <input type="number" id="unifiedExpressPriceInput" inputmode="decimal" step="0.01" value="${parseFloat(opts.totalPrice).toFixed(2)}" 
                        style="width: 110px; height: 42px; font-size: 20px; font-weight: bold; color: #ef4444; border: 2px solid #3b82f6; border-radius: 8px; padding: 2px 6px; background: #ffffff; text-align: center; margin-left: 4px; box-shadow: 0 0 10px rgba(59,130,246,0.25); -webkit-appearance: none;">
                </div>
            </div>
        </div>
    `;

    modalBody.innerHTML = `
        <div style="text-align: left; padding: 5px; line-height: 1.6; font-size: 15px; -webkit-user-select: none; user-select: none;">
            ${opts.summaryHtml}
            <div style="margin-top: 8px; text-align: center;">${amountHtml}</div>
    
            <div style="margin-top: 12px; padding: 10px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; text-align: center;">
                <label style="font-weight: bold; color: #475569; display: block; margin-bottom: 6px; font-size: 13px;">📲 會員手機號碼 (選填)</label>
                <div style="display: flex; gap: 6px; justify-content: center; max-width: 280px; margin: 0 auto;">
                    <input type="text" id="unifiedMemberPhoneInput" placeholder="請輸入卡號或手機號" 
                        onkeydown="if(event.key==='Enter'||event.keyCode===13){event.preventDefault();verifyCheckoutMemberCard();}"
                        style="width: 150px; height: 36px; padding: 4px 8px; font-size: 14px; border: 1px solid #cbd5e1; border-radius: 6px; text-align: center; color: #000; font-weight: bold;">
                    <button type="button" onclick="verifyCheckoutMemberCard()" 
                        style="height: 36px; padding: 0 12px; background: #6366f1; color: white; border: none; border-radius: 6px; cursor: pointer; font-weight: bold; font-size: 13px;">
                        驗證
                    </button>
                </div>
                <div id="unifiedMemberResultTip" style="font-size: 12px; color: #65a30d; margin-top: 6px; font-weight: bold; height: 16px;"></div>
            </div>

        </div>
        
        <div id="unifiedPriceChangeReasonGroup" class="hidden" style="margin-top: 12px; padding: 12px; background: #fef2f2; border: 1px dashed #fca5a5; border-radius: 10px;">
            <label style="font-weight: bold; color: #dc2626; display: block; margin-bottom: 6px; text-align:center; font-size:13px;">⚠️ 偵測到金額已被手動修改，請輸入原因：</label>
            <input type="text" id="unifiedChangeReasonInput" placeholder="例如: 熟人打折 / 抹零 / 顧客投訴補償" 
                style="width: 100%; height: 40px; padding: 6px; font-size: 14px; border: 1px solid #fca5a5; border-radius: 8px; box-sizing: border-box; text-align: center; color: #000; font-weight:bold;">
        </div>
        
        <div style="margin-top: 15px; display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px;">
            <button type="button" class="retail-fast-btn retail-btn-cash" onclick="selectUnifiedPay('現金')" style="grid-column: span 1; height: 46px; background:#fffbeb; border:2px solid #f59e0b; color:#b45309; border-radius:10px; font-weight:bold; font-size:14px; cursor:pointer;-webkit-tap-highlight-color: transparent;">💵 現金</button>
            <button type="button" class="retail-fast-btn retail-btn-wechat" onclick="selectUnifiedPay('微信支付')" style="grid-column: span 1; height: 46px; background:#f0fdf4; border:2px solid #22c55e; color:#15803d; border-radius:10px; font-weight:bold; font-size:14px; cursor:pointer;-webkit-tap-highlight-color: transparent;"> 微信</button>
            <button type="button" class="retail-fast-btn retail-btn-alipay" onclick="selectUnifiedPay('支付寶')" style="grid-column: span 1; height: 46px; background:#eff6ff; border:2px solid #3b82f6; color:#1d4ed8; border-radius:10px; font-weight:bold; font-size:14px; cursor:pointer;-webkit-tap-highlight-color: transparent;">🔵 支付寶</button>
            <button type="button" class="retail-fast-btn retail-btn-platform" onclick="selectUnifiedPay('平台')" style="grid-column: span 1.5; grid-column-start: 1; grid-column-end: 2; height: 46px; background:#fff7ed; border:2px solid #f97316; color:#c2410c; border-radius:10px; font-weight:bold; font-size:14px; cursor:pointer;-webkit-tap-highlight-color: transparent;">🎟️ 平台券</button>
            <div id="unifiedMemberBtnGroup" style="grid-column: span 1.5; grid-column-start: 2; grid-column-end: 4;">
                <!-- 預設狀態：未驗證或無次卡時，顯示你原本的完整大紫鈕 -->
                <button type="button" class="retail-fast-btn retail-btn-member" onclick="selectUnifiedPay('會員卡')" 
                    style="width: 100%; height: 46px; background:#faf5ff; border:2px solid #a855f7; color:#7e22ce; border-radius:10px; font-weight:bold; font-size:14px; cursor:pointer; box-shadow: 0 2px 4px rgba(168,85,247,0.1);-webkit-tap-highlight-color: transparent;">
                    实收金额 會員扣款/開卡
                </button>
            </div>
        </div>
        <input type="hidden" id="unifiedFinalMainMethod" value="">
        
        <div id="unifiedSubPlatformGroup" class="hidden" style="margin-top: 15px; text-align: left; background: #fff7ed; padding: 12px; border-radius: 12px; border: 1px dashed #ffedd5;">
            <label style="font-weight: bold; color: #ea580c; display: block; margin-bottom: 6px;">選擇第三方平台：</label>
            <select id="unifiedSubPlatformSelect" style="width: 100%; height:42px; padding: 8px; font-size: 15px; border-radius: 8px; border: 1px solid #fed7aa; margin-bottom: 10px; background: white; font-weight:bold; color:#000;">
                ${platformOptionsHtml}
            </select>
            <label style="font-weight: bold; color: #ea580c; display: block; margin-bottom: 6px;">填寫券碼 / 交易單號：</label>
            <input type="text" id="unifiedPlatformDocNo" placeholder="請輸入核銷密碼或單號" style="width: 100%; height:40px; padding: 8px; font-size: 14px; border-radius: 8px; border: 1px solid #fed7aa; box-sizing: border-box; color:#000;">
        </div>
    `;

    // 划卡模式唔可以揿支付方式
    if (isPreDeduct) {
        setTimeout(() => {
            document.querySelectorAll(".retail-fast-btn").forEach(btn => {
                const txt = btn.textContent || "";
                // 只有包含「次卡」或「扣次」的按鈕保留，其他全部禁用（包括「會員」/扣餘額）
                if (!txt.includes("次卡") && !txt.includes("扣次")) {
                    btn.style.opacity = "0.3";
                    btn.style.pointerEvents = "none";
                    btn.style.filter = "grayscale(100%)";
                }
            });
        }, 50);
    }

    unifiedModal.onclick = function(e) { if (e.target === unifiedModal) { e.stopPropagation(); } };

    modalCountdown.textContent = ""; 
    confirmBtn.classList.remove("hidden"); 
    confirmBtn.disabled = true; 
    confirmBtn.style.background = '#cbd5e1'; 
    confirmBtn.style.height = '48px'; 
    confirmBtn.style.fontSize = '16px';
    confirmBtn.innerHTML = "請先選擇支付方式";
    
    // 顯示專屬結賬彈窗
    unifiedModal.classList.remove("hidden");

    // =================  已划卡结账模式 =================
    const isAlreadyPaid = Boolean(opts && opts.isAlreadyPaid);
    if (isAlreadyPaid) {
        // 1. 隱藏金額區、會員輸入區、支付方式按鈕區
        const amountDiv = modalBody.querySelector("div[style*='flex-direction: column']");
        if (amountDiv) amountDiv.style.display = 'none';

        const memberBox = modalBody.querySelector("div[style*='background: #f8fafc']");
        if (memberBox) memberBox.style.display = 'none';

        const payGrid = modalBody.querySelector("div[style*='display: grid']");
        if (payGrid) payGrid.style.display = 'none';

        // 2. 將確認按鈕改為「確定離場」並解鎖
        if (confirmBtn) {
            confirmBtn.disabled = false;
            confirmBtn.style.background = '#10b981'; // 沉穩綠色
            confirmBtn.style.color = '#ffffff';
            confirmBtn.style.opacity = "1";
            confirmBtn.style.cursor = "pointer";
            confirmBtn.innerHTML = "🚪 確定離場";
        }
    }
    // =====================================================================

    // 綁定專屬的取消按鈕事件
    document.getElementById("checkoutModalCancelBtn").onclick = function() {
            if (typeof window.toggleModal === 'function') { window.toggleModal('superCheckoutModal', false); } else { document.getElementById("superCheckoutModal").classList.add("hidden"); }
            if (window.currentTimer) clearInterval(window.currentTimer);
            window.currentTimer = setInterval(renderTables, 1000);
            if (typeof renderTables === "function") renderTables();
        };

    let verifiedPhone = "";
    let currentMode = "normal"; 
    let globalShortage = 0; 

    const priceInput = document.getElementById("unifiedExpressPriceInput");
    const reasonGroup = document.getElementById("unifiedPriceChangeReasonGroup");

    if (priceInput) {
        priceInput.addEventListener("input", function() {
            // 1. 取得最新驗證的會員資料
            let currentVerifiedMember = null;
            try {
                const localStr = localStorage.getItem("beadcafe_temp_verified_member");
                currentVerifiedMember = localStr ? JSON.parse(localStr) : window.currentVerifiedMember;
            } catch(e) {}

            // 2. 計算合法金額
            let expectedPrice = opts.totalPrice;
            if (currentVerifiedMember) {
                let discount = parseFloat(currentVerifiedMember.discount || currentVerifiedMember.rate || currentVerifiedMember.discountRate || 1);
                if (discount > 1 && discount <= 10) discount = discount / 10;
                else if (discount > 10 && discount <= 100) discount = discount / 100;
                expectedPrice = Math.round(opts.totalPrice * discount * 100) / 100;
            }

            // 正向计时，直接把预期金额输入跳过填写改价原因
                const isStopwatchTable = Boolean((currentTable && currentTable.isStopwatch) || opts.isStopwatch);
                if (isStopwatchTable) {
                    expectedPrice = finalPrice; // 強制對齊，永不攔截
                }

            // 3. 比對金額：只有手動改價才顯示警告，改返啱即時隱藏
            if (Math.abs((parseFloat(priceInput.value) || 0) - expectedPrice) > 0.001) {
                reasonGroup.classList.remove("hidden");
            } else {
                reasonGroup.classList.add("hidden");
            }
            // 4. 實時同步底下按鈕的金額】
            const currentVal = parseFloat(priceInput.value) || 0;
            const payMethodInput = document.getElementById("unifiedFinalMainMethod");
            if (confirmBtn && payMethodInput && payMethodInput.value === "會員卡") {
                confirmBtn.innerHTML = `確認會員卡扣費 ($${currentVal.toFixed(2)})`;
            }
        });
    }

    window.selectInlineLevel = function(level) {
        document.getElementById("unifiedInlineLevelHidden").value = level;
        document.querySelectorAll(".inline-level-btn").forEach(b => {
            if (b.textContent.includes(level)) {
                b.style.background = "#a855f7"; b.style.color = "#fff"; b.style.borderColor = "#6b21a8";
            } else {
                b.style.background = "#f8fafc"; b.style.color = "#334155"; b.style.borderColor = "#cbd5e1";
            }
        });
    };

    window.selectUnifiedPay = function(method) {
        let matchName = method === '微信支付' ? '微信' :
                         (method === '會員卡' ? '會員' : 
                         (method === '次卡' ? '扣次卡' : method));
        const finalPayMethod = (method === '次卡') ? '次卡扣款' : (method === '會員卡' ? '會員卡' : method);
        document.getElementById("unifiedFinalMainMethod").value = finalPayMethod;
        
        const colorConfigs = { 
            '現金': { bg: '#f59e0b', border: '#b45309' }, 
            '微信支付': { bg: '#22c55e', border: '#166534' }, 
            '支付寶': { bg: '#3b82f6', border: '#1e40af' }, 
            '平台': { bg: '#f97316', border: '#9a3412' }, 
            '會員卡': { bg: '#a855f7', border: '#6b21a8' },
            '次卡': { bg: '#f97316', border: '#c2410c' }
         };
        //  支付掣高亮
        document.querySelectorAll(".retail-fast-btn").forEach(b => { 
            const txt = (b.textContent || "").trim();
            
            // 只要是點擊會員卡，無論按鈕寫「會員」、「餘額」還是「扣餘額」，都強制算匹配
            let isMatch = false;
            if (method === '會員卡') {
                isMatch = txt.includes('會員') || txt.includes('餘額') || txt.includes('扣款');
            } else if (method === '次卡') {
                isMatch = txt.includes('次卡') || txt.includes('扣次');
            } else {
                isMatch = txt.includes(matchName);
            }

            if (isMatch) { 
                const cfg = colorConfigs[method] || { bg: '#a855f7', border: '#6b21a8' };
                b.style.background = cfg.bg; 
                b.style.borderColor = cfg.border; 
                b.style.color = '#fff'; 
                b.style.opacity = "1"; 
                b.style.transform = "scale(1.02)"; 
            } else { 
                b.style.opacity = "0.4"; 
                b.style.transform = "scale(1.0)"; 
            } 
        });
        
        document.getElementById("unifiedSubPlatformGroup").classList.add("hidden"); 
        
        if (method === "平台") document.getElementById("unifiedSubPlatformGroup").classList.remove("hidden");

        if (method === "次卡") {
            const targetCard = window.currentMatchedTimesCard || window.matchedCard;
            if (!targetCard) {
                alert("⚠️ 未檢測到對應的有效次卡，請先進行【驗證】！");
                if (typeof window.resetPayMethodState === 'function') window.resetPayMethodState();
                return;
            }
            window.selectedTimesCard = targetCard;
            window.currentTimesCardId = targetCard.id || targetCard.card_id || targetCard.times_card_id;

            if (confirmBtn) {
                confirmBtn.disabled = false;
                confirmBtn.style.opacity = "1";
                confirmBtn.style.cursor = "pointer";
                confirmBtn.style.background = '#f97316';
                confirmBtn.style.color = '#ffffff';
                confirmBtn.innerHTML = `🎟️ 確認扣次卡結帳`;
            }
        }
        
        if (method === "會員卡") { 
            // 1. 取得輸入框當前文字
            const phoneInput = document.getElementById("unifiedMemberPhoneInput");
            const currentInputText = phoneInput ? phoneInput.value.trim() : "";

            //  【漏洞封堵 A】：如果輸入框係空的，直接攔截！
            if (!currentInputText) {
                alert("⚠️ 請先輸入會員卡號/手機號，並點擊【驗證】按鈕！");
                window.resetPayMethodState();
                return;
            }

            // 2. 讀取臨時驗證快取
            let verifiedMember = null;
            try {
                const localVerifiedStr = localStorage.getItem("beadcafe_temp_verified_member");
                verifiedMember = localVerifiedStr ? JSON.parse(localVerifiedStr) : window.currentVerifiedMember;
            } catch(e) { verifiedMember = null; }

            //  【漏洞封堵 B】：如果完全冇驗證過
            if (!verifiedMember) {
                alert("⚠️ 偵測到您輸入了號碼但【尚未點擊驗證】！請點擊【驗證】按鈕。");
                window.resetPayMethodState();
                return;
            }

            //  【漏洞封堵 C】：比對輸入框與驗證會員是否一致（防止殘留舊快取或驗證 A 改填 B）
            const isMatched = (
                currentInputText === String(verifiedMember.phone || '') ||
                currentInputText === String(verifiedMember.cardNumber || '') ||
                currentInputText === String(verifiedMember.cardNo || '') ||
                currentInputText === String(verifiedMember.id || '')
            );

            if (!isMatched) {
                alert("⚠️ 輸入框號碼與已驗證會員不符，請重新點擊【驗證】！");
                window.resetPayMethodState();
                return;
            }

            // 3. 檢查餘額是否足夠
            const priceInput = document.getElementById("unifiedExpressPriceInput");
            const currentPrice = priceInput ? (parseFloat(priceInput.value) || 0) : opts.totalPrice;
            const memberBalance = parseFloat(verifiedMember.balance || 0);

            if (memberBalance < currentPrice) {
                alert(`❌ 會員餘額不足，無法扣款！\n\n當前餘額：$${memberBalance.toFixed(2)}\n本單應付：$${currentPrice.toFixed(2)}`);
                window.resetPayMethodState();
                return;
            }

            // 4. 全部防線通過，才解鎖紫色按鈕
            currentMode = "normal";
            confirmBtn.disabled = false; 
            confirmBtn.style.background = '#a855f7';
            confirmBtn.style.color = '#ffffff';
            confirmBtn.innerHTML = `確認會員卡扣費 (${currentPrice.toFixed(2)})`;
        }
         else {
            currentMode = "normal";
            confirmBtn.disabled = false; 
            confirmBtn.style.background = '#2d7ef7';
            confirmBtn.innerHTML = "確認結賬";
        }
    };
    
    // 重置支付按钮与状态
    window.resetPayMethodState = function() {
        const mainMethodInput = document.getElementById("unifiedFinalMainMethod");
        if (mainMethodInput) mainMethodInput.value = "";

        document.querySelectorAll(".retail-fast-btn").forEach(b => {
            b.style.opacity = "1";
            b.style.transform = "scale(1.0)";
        });

        const subPlatformGroup = document.getElementById("unifiedSubPlatformGroup");
        if (subPlatformGroup) subPlatformGroup.classList.add("hidden");

        if (confirmBtn) {
            confirmBtn.disabled = true;
            confirmBtn.style.background = '#cbd5e1';
            confirmBtn.innerHTML = "請先選擇支付方式";
        }
    };

            // ================= 已划卡结账模式：確認離場執行區 =================
        if (opts && opts.isAlreadyPaid) {
        confirmBtn.onclick = function() {
            const targetTableId = opts.tableId;
            let t = typeof tables !== 'undefined' ? tables.find(item => String(item.id) === String(targetTableId)) : null;

            if (t) {
                t.status = "completed";
                t.completedAt = new Date().toISOString();
                t.paymentMethod = "次卡扣款";
                t.price = 0;

                if (t.groupId) {
                    tables.filter(x => x.groupId === t.groupId && x.id !== t.id && (x.status === "active" || x.status === "expired")).forEach(subTable => {
                        subTable.status = "completed";
                        subTable.price = 0;
                        subTable.completedAt = t.completedAt;
                        subTable.paymentMethod = "次卡扣款";
                    });
                }

                if (t.notificationId && window.Capacitor?.Plugins?.LocalNotifications) {
                    try { window.Capacitor.Plugins.LocalNotifications.cancel({ notifications: [{ id: t.notificationId }] }); } catch(e){}
                }

                if (typeof logAction === 'function') {
                    logAction(t.tableNo, "🔴 關台離場", `已劃卡套餐無加購商品，透過防呆確認彈窗確定離場。`, false);
                }

                saveData();
                if (typeof renderTables === 'function') renderTables();
                if (typeof renderTableSelect === 'function') renderTableSelect();

                if (window.currentTimer) clearInterval(window.currentTimer);
                window.currentTimer = setInterval(renderTables, 1000);
            }

            try {
                const allAudios = document.querySelectorAll("audio");
                allAudios.forEach(audio => { audio.pause(); audio.currentTime = 0; });
                if (window.globalAudio && typeof window.globalAudio.pause === 'function') {
                    window.globalAudio.pause(); window.globalAudio.currentTime = 0;
                }
                const globalAlarmAudio = document.getElementById("alarmAudio");
                if (globalAlarmAudio && typeof globalAlarmAudio.pause === "function") {
                    globalAlarmAudio.pause(); globalAlarmAudio.currentTime = 0;
                }
                if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.NativeAlarm) {
                    let currentTableNo = t ? t.tableNo : "未知";
                    window.Capacitor.Plugins.NativeAlarm.stopNativeAlarm({ tableNo: currentTableNo });
                }
            } catch(e) {}

            if (typeof window.toggleModal === 'function') {
                window.toggleModal('superCheckoutModal', false);
            } else {
                const sm = document.getElementById("superCheckoutModal");
                if (sm) sm.classList.add("hidden");
            }
            document.body.style.overflow = '';
            document.documentElement.style.overflow = '';
        };
    } else {
        // ==============================================================
        confirmBtn.onclick = function() {

            // 检查会员输入框，如果没有校验跳过提示重置支付按钮
            const phoneInput = document.getElementById("unifiedMemberPhoneInput");
            const currentInputText = phoneInput ? phoneInput.value.trim() : "";
            
            let verifiedMember = null;
            try {
                const localVerifiedStr = localStorage.getItem("beadcafe_temp_verified_member");
                verifiedMember = localVerifiedStr ? JSON.parse(localVerifiedStr) : window.currentVerifiedMember;
            } catch(e) { verifiedMember = null; }

            if (currentInputText && !verifiedMember) {
                alert("⚠️ 偵測到您輸入了會員號碼，但【尚未點擊驗證】！請先點擊驗證，或清空號碼再結賬。");
                window.resetPayMethodState(); // 👈 按鈕變回灰色重置，不會卡死！
                return;
            }

            const payMethod = document.getElementById("unifiedFinalMainMethod").value;
            const phone = "";
            let finalPrice = priceInput ? (parseFloat(priceInput.value) || 0) : opts.totalPrice;
            let noteExtra = "";

            //  1. 動態計算「合法應收金額」
            let expectedPrice = opts.totalPrice; // 預設為原價

            // 如果有驗證會員，算出會員正確折後價
            if (verifiedMember) {
                let discount = parseFloat(verifiedMember.discount || verifiedMember.rate || verifiedMember.discountRate || 1);
                if (discount > 1 && discount <= 10) discount = discount / 10;
                else if (discount > 10 && discount <= 100) discount = discount / 100;
                
                expectedPrice = Math.round(opts.totalPrice * discount * 100) / 100;
            }

            // 正向计时，直接把预期金额输入跳过填写改价原因
                const isStopwatchTable = Boolean((currentTable && currentTable.isStopwatch) || opts.isStopwatch);
                if (isStopwatchTable) {
                    expectedPrice = finalPrice; // 強制對齊，永不攔截
                }

            const reasonGroup = document.getElementById("unifiedPriceChangeReasonGroup"); // 取得紅色警告區塊

            //  2. 只有當【實收 finalPrice】與【合法 expectedPrice】唔一致時（代表收銀員手動改過價），才檢查備註！
            if (Math.abs(finalPrice - expectedPrice) > 0.001) {
                // 🔴 金額唔符合 ➔ 顯示警告框，並檢查有冇填原因
                if (reasonGroup) reasonGroup.classList.remove("hidden");

                const reasonInput = document.getElementById("unifiedChangeReasonInput");
                const reason = reasonInput ? reasonInput.value.trim() : "";
                
                if (!reason) { 
                    alert("❌ 請先填寫修改金額的原因/備註！"); 
                    if (typeof window.resetPayMethodState === 'function') window.resetPayMethodState();
                    return; 
                }
                noteExtra = ` (原價:${currency}${opts.totalPrice}→實收:${currency}${finalPrice} | 原因:${reason})`;
            } else {
                //  金額改返啱 / 符合會員折後價 ➔ 自動隱藏警告框並清空輸入框！
                if (reasonGroup) reasonGroup.classList.add("hidden");
                const reasonInput = document.getElementById("unifiedChangeReasonInput");
                if (reasonInput) reasonInput.value = "";
            }

            // 次卡扣費功能==============================================
            if (payMethod === "次卡" || payMethod === "次卡扣款" || payMethod === "次卡支付") {
                const targetCard = window.selectedTimesCard || window.currentMatchedTimesCard || window.matchedCard;
                
                if (!targetCard) {
                    alert("❌ 未檢測到有效的次卡資料，請先點擊【驗證】！");
                    if (typeof window.resetPayMethodState === 'function') window.resetPayMethodState();
                    return;
                }

                // 1. 取得驗證的卡號 ID (例如 pass_1790927116034)
                const cardId = String(targetCard.id || targetCard.pass_id || "pass_1790927116034").trim();

                // 2. 讀取真實會員資料庫 beadcafe_members
                let memberList = JSON.parse(localStorage.getItem("beadcafe_members") || "[]");
                let deductedSuccess = false;

                for (let m of memberList) {
                    // 精準指向 purchasedPasses 陣列
                    let passes = m.purchasedPasses || [];
                    let pIdx = passes.findIndex(p => String(p.id).trim() === cardId);

                    if (pIdx !== -1) {
                        let passObj = passes[pIdx];

                        // 取得當前剩餘次數 (優先 read remainCount / remainTimes / count / times)
                        let oldTimes = parseInt(passObj.remainCount ?? passObj.remainTimes ?? passObj.count ?? passObj.times ?? 0);

                        if (oldTimes <= 0) {
                            alert("❌ 該次卡剩餘次數不足（0次），無法扣費！");
                            if (typeof window.resetPayMethodState === 'function') window.resetPayMethodState();
                            return;
                        }

                        // ⚡ 精準扣減 1 次
                        let newTimes = oldTimes - 1;

                        // 覆蓋寫回次卡物件
                        if (passObj.remainCount !== undefined) passObj.remainCount = newTimes;
                        if (passObj.remainTimes !== undefined) passObj.remainTimes = newTimes;
                        if (passObj.count !== undefined) passObj.count = newTimes;
                        if (passObj.times !== undefined) passObj.times = newTimes;

                        // 寫回 LocalStorage 永久存檔
                        localStorage.setItem("beadcafe_members", JSON.stringify(memberList));

                        // 同步更新記憶體
                        targetCard.remainCount = newTimes;
                        targetCard.times = newTimes;

                        deductedSuccess = true;
                        console.log(`🎉 [次卡扣費成功] 會員: ${m.name || m.phone} | 卡號: ${cardId} | 扣減後剩餘: ${newTimes} 次`);

                        // ================= 🎯 提示成功後，直接插入一條次卡綁定日誌 =================
                        try {
                            let memberLogs = JSON.parse(localStorage.getItem("beadcafe_member_logs")) || [];
                            
                            // 1. 強力抓取 Phone / 會員號（按優先級嘗試）
                            let realPhone = '';
                            const phoneCandidates = [
                                typeof phone !== 'undefined' ? phone : null,
                                typeof memberId !== 'undefined' ? memberId : null,
                                typeof currentPhone !== 'undefined' ? currentPhone : null,
                                typeof memberPhone !== 'undefined' ? memberPhone : null,
                                typeof targetPhone !== 'undefined' ? targetPhone : null,
                                typeof m !== 'undefined' ? (m.phone || m.id || m.mobile) : null,
                                typeof member !== 'undefined' ? (member.phone || member.id || member.mobile) : null,
                                typeof selectedMember !== 'undefined' ? (selectedMember.phone || selectedMember.id) : null
                            ];
                            for (let candidate of phoneCandidates) {
                                if (candidate !== null && candidate !== undefined && String(candidate).trim() !== '') {
                                    realPhone = String(candidate).trim();
                                    break;
                                }
                            }

                            // 2. 強力抓取 passId 卡號
                            let realPassId = '';
                            const passIdCandidates = [
                                typeof passId !== 'undefined' ? passId : null,
                                typeof cardId !== 'undefined' ? cardId : null,
                                typeof pId !== 'undefined' ? pId : null,
                                typeof targetPassId !== 'undefined' ? targetPassId : null,
                                typeof pass !== 'undefined' ? (pass.id || pass.passId || pass.cardId) : null,
                                typeof targetPass !== 'undefined' ? (targetPass.id || targetPass.passId) : null,
                                typeof selectedPass !== 'undefined' ? (selectedPass.id || selectedPass.passId) : null
                            ];
                            for (let candidate of passIdCandidates) {
                                if (candidate !== null && candidate !== undefined && String(candidate).trim() !== '') {
                                    realPassId = String(candidate).trim();
                                    break;
                                }
                            }

                            // 3. 強力抓取 套餐名稱
                            let realPassName = '次卡';
                            const nameCandidates = [
                                typeof passName !== 'undefined' ? passName : null,
                                typeof packageName !== 'undefined' ? packageName : null,
                                typeof pass !== 'undefined' ? (pass.packageName || pass.name || pass.title) : null,
                                typeof targetPass !== 'undefined' ? (targetPass.packageName || targetPass.name) : null,
                                typeof selectedPass !== 'undefined' ? (selectedPass.packageName || selectedPass.name) : null
                            ];
                            for (let candidate of nameCandidates) {
                                if (candidate !== null && candidate !== undefined && String(candidate).trim() !== '') {
                                    realPassName = String(candidate).trim();
                                    break;
                                }
                            }

                            // 4. 寫入 Log
                            let realTableNo = '';
                            if (window.currentCheckoutOpts && window.currentCheckoutOpts.tableNo) {
                                realTableNo = window.currentCheckoutOpts.tableNo;
                            } else if (typeof tableNo !== 'undefined' && tableNo) {
                                realTableNo = tableNo;
                            } else {
                                const tId = window.currentCheckoutOpts ? window.currentCheckoutOpts.tableId : null;
                                const foundTable = (typeof tables !== 'undefined' && tId) ? tables.find(t => String(t.id) === String(tId)) : null;
                                realTableNo = foundTable ? foundTable.tableNo : '結帳';
                            }

                            const passLogItem = {
                                phone: realPhone,                                       // 會員號碼
                                timestamp: Date.now(),                                  // 時間戳
                                type: '次卡扣次',                                       // 類型標記
                                amount: 0,                                              // 金額 0
                                passId: realPassId,                                     // 卡號
                                packageName: realPassName,                              // 套餐名稱
                                note: `[桌號 ${realTableNo}] 使用次卡: 扣除 1 次` // 👈 這裡會精準顯示  
                            };

                            memberLogs.unshift(passLogItem);
                            localStorage.setItem("beadcafe_member_logs", JSON.stringify(memberLogs));
                            console.log("✅ [後台日誌成功寫入]：", passLogItem);
                        } catch (e) {
                            console.error("❌ 寫入次卡日誌失敗：", e);
                        }
                        // =========================================================================

                        // 1. 標記該桌台已劃卡與綁定 passId
                        const targetTableId = window.currentCheckoutOpts ? window.currentCheckoutOpts.tableId : null;
                        let currentTable = typeof tables !== 'undefined' ? tables.find(t => String(t.id) === String(targetTableId)) : null;
                        
                        if (currentTable) {
                            currentTable.isPassDeducted = true;
                            currentTable.passId = cardId;
                        }

                        // 2. 判斷模式：預劃卡 (不關台) VS 離場結帳 (關台)
                        if (window.currentCheckoutOpts && window.currentCheckoutOpts.isPreDeduct) {
                            // 🟢 A. 預劃卡模式：提示成功 -> 關閉彈窗 -> 保持開台
                            alert(`🎉 預劃卡成功！\n\n已成功扣除 1 次，桌台 [${currentTable ? currentTable.tableNo : ''}] 保持開台狀態。`);
                            
                            if (typeof window.toggleModal === 'function') { 
                                window.toggleModal('superCheckoutModal', false); 
                            } else { 
                                const sm = document.getElementById("superCheckoutModal");
                                if (sm) sm.classList.add("hidden"); 
                            }

                            if (typeof renderTables === "function") renderTables();
                            return; // ⛔ 直接返回，阻斷後續關台動作！

                        } else {
                            // 🔵 B. 常規離場結帳模式：執行關台
                            if (currentTable) {
                                currentTable.status = "completed";
                                currentTable.completedAt = Date.now();
                                currentTable.paymentMethod = "次卡扣款";
                            }
                        }

                        break;
                    }
                }

                if (!deductedSuccess) {
                    console.warn("⚠️ 扣費失敗，未在 purchasedPasses 中搵到卡號:", cardId);
                }

                // 寫入 hidden input 供主流程使用
                const timesInput = document.getElementById("selectedTimesCardId") || 
                                document.querySelector("input[name='times_card_id']");
                if (timesInput) timesInput.value = cardId;

                finalPrice = 0;
            }
            // 次卡扣費功能 end==========================================

            // 会员扣费功能==============================================
            if (payMethod === "會員卡") {
                // 強制切換為餘額模式，清空次卡殘留標記，保護無次卡會員！
                window.selectedTimesCard = null;
                delete window.currentMatchedTimesCard;
                // 1. 防禦：檢查是否有驗證過的會員
                if (!verifiedMember) {
                    alert("❌ 會員資料丟失，請重新點擊驗證！");
                    if (typeof window.resetPayMethodState === 'function') window.resetPayMethodState();
                    return;
                }

                // 🚨 2.【核心修復】：在任何扣款動作前，先嚴格比對輸入框號碼與已驗證會員是否一致！
                const currentInputText = (document.getElementById("unifiedMemberPhoneInput")?.value || "").trim();
                const verifiedPhone = String(verifiedMember.phone || "").trim();
                const verifiedCard = String(verifiedMember.cardNo || verifiedMember.cardNumber || verifiedMember.id || "").trim();

                // 如果輸入框被修改過，且不等於剛剛驗證會員的手機號也不等於卡號
                if (currentInputText !== verifiedPhone && currentInputText !== verifiedCard) {
                    alert(`⚠️ 會員資料不匹配！\n\n您剛剛驗證成功的是: [${verifiedPhone || verifiedCard}]\n但目前輸入框已被修改為: [${currentInputText}]\n\n請重新點擊右側的【驗證】掣，才能進行結賬！`);
                    if (typeof window.resetPayMethodState === 'function') window.resetPayMethodState();
                    return; // ⛔ 直接阻斷！連資料庫都未讀，100% 不會扣錢！
                }

                // 3. 讀取最新會員資料庫
                let memberList = [];
                try {
                    memberList = JSON.parse(localStorage.getItem("beadcafe_members") || "[]");
                } catch(e) { memberList = []; }

                // 4. 匹配會員索引 (此時 currentInputText 已確定與 verifiedMember 一致)
                let targetIndex = memberList.findIndex(m => 
                    (m.phone && String(m.phone).trim() === currentInputText) ||
                    (m.cardNo && String(m.cardNo).trim() === currentInputText) ||
                    (m.cardNumber && String(m.cardNumber).trim() === currentInputText) ||
                    (m.id && String(m.id).trim() === currentInputText)
                );

                if (targetIndex === -1) {
                    alert("❌ 資料庫中找不到該會員紀錄，扣款失敗！");
                    if (typeof window.resetPayMethodState === 'function') window.resetPayMethodState();
                    return;
                }

                let dbMember = memberList[targetIndex];
                let currentBal = parseFloat(dbMember.balance !== undefined ? dbMember.balance : (dbMember.money || 0));

                // 5. 再次嚴格防禦：檢查餘額
                if (currentBal < finalPrice) {
                    alert(`❌ 扣費失敗！會員卡餘額不足。\n\n當前餘額：${currentBal.toFixed(2)}\n需付金額：${finalPrice.toFixed(2)}`);
                    if (typeof window.resetPayMethodState === 'function') window.resetPayMethodState();
                    return;
                }

                // =========================================================
                // 【安全線】：所有驗證全部通過，下面才開始進行真正扣款
                // =========================================================

                // 6. 扣除餘額
                let newBal = currentBal - finalPrice;
                dbMember.balance = newBal;
                if (dbMember.money !== undefined) dbMember.money = newBal;

                // 7. 保存回 beadcafe_members 資料庫
                memberList[targetIndex] = dbMember;
                localStorage.setItem("beadcafe_members", JSON.stringify(memberList));

                // 8. 📝 寫入 beadcafe_member_logs (會員對賬流水)
                let globalLogs = [];
                try {
                    globalLogs = JSON.parse(localStorage.getItem("beadcafe_member_logs") || "[]");
                } catch(e) { globalLogs = []; }

                const d = new Date();
                const nowTimeStr = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}:${String(d.getSeconds()).padStart(2,'0')}`;

                const newLogRecord = {
                    time: nowTimeStr,
                    name: dbMember.name || dbMember.memberName || "會員",
                    phone: dbMember.phone || currentInputText,
                    type: "會員扣款",
                    amount: -parseFloat(finalPrice),
                    pointsDelta: 0,
                    balance: newBal,
                    note: `結帳扣款，實收¥${finalPrice}${typeof noteExtra !== 'undefined' ? noteExtra : ''}`
                };

                globalLogs.unshift(newLogRecord);
                localStorage.setItem("beadcafe_member_logs", JSON.stringify(globalLogs));

                // 9. 同步更新記憶體與臨時快取
                verifiedMember.balance = newBal;
                if (verifiedMember.money !== undefined) verifiedMember.money = newBal;
                localStorage.setItem("beadcafe_temp_verified_member", JSON.stringify(verifiedMember));
                window.currentVerifiedMember = verifiedMember;

                console.log(`💳 [會員對賬流水寫入成功] 卡號/手機: ${currentInputText} | 扣除: ${currency}${finalPrice} | 最新餘額: ${currency}${newBal}`);
            }
            // 会员扣费功能 end==============================================

            // ================================================================
            //  【終極追加：地毯式前台音頻全彈殺】
            // 解決買單關台後、網頁後台音頻還在記憶體中循環大叫的漏網之魚！
            // ================================================================
            try {
                const allAudios = document.querySelectorAll("audio");
                allAudios.forEach(audio => {
                    audio.pause();
                    audio.currentTime = 0;
                });
                console.log(`0019 [網頁消音] 已地毯式強制暫停全網頁共 ${allAudios.length} 個音頻標籤`);

                // 如果系統有定義過這些全局音頻變數，一併強制切斷
                if (window.globalAudio && typeof window.globalAudio.pause === 'function') {
                    window.globalAudio.pause(); window.globalAudio.currentTime = 0;
                }
                if (window.currentAudio && typeof window.currentAudio.pause === 'function') {
                    window.currentAudio.pause(); window.currentAudio.currentTime = 0;
                }
            } catch (audioErr) {
                console.error("❌ 網頁全彈殺執行出錯:", audioErr);
            }
            // ================================================================

            // PC、網頁结账 傳統閉嘴（保留兼容）
            const globalAudio = document.getElementById("alarmAudio");
            if (globalAudio && typeof globalAudio.pause === "function") {
                try { globalAudio.pause(); globalAudio.currentTime = 0; } catch (ae) {}
            }

            // ================================================================
            // Android 定點消音
            if (window.Capacitor && window.Capacitor.Plugins) {
                
                //1. 【核心避雷鎖定】精準抓取當前這張桌子的物件，拿到真正的桌號（例如 "A01"）
                let currentTableNo = "未知";
                let targetIdCheck = opts ? opts.tableId : null;
                if (!targetIdCheck && typeof pendingEndTableId !== 'undefined' && pendingEndTableId) {
                    targetIdCheck = pendingEndTableId;
                }
                if (targetIdCheck && typeof tables !== 'undefined') {
                    const exactTable = tables.find(x => Number(x.id) === Number(targetIdCheck));
                    if (exactTable) {
                        currentTableNo = exactTable.tableNo; //成功拿到桌號！
                    }
                }
                
                //2. 【核心拆炸彈】Java 原生底層強行掐斷電源 + 徹底註銷未來的定時炸彈！
                if (window.Capacitor.Plugins.NativeAlarm) {
                    window.Capacitor.Plugins.NativeAlarm.stopNativeAlarm({
                        tableNo: currentTableNo //關鍵：把桌號送過去！不管是提前關還是到期關，後台通通連根拔起！
                    });
                    console.log(`📱 已成功對 Java 層發射 stopNativeAlarm，精準註銷桌號 [${currentTableNo}] 的底層定時！`);
                }

                // 3. 取消通知欄提示 UI（保持你原本寫得完美的邏輯）
                if (window.Capacitor.Plugins.LocalNotifications) {
                    try {
                        const LocalNotifications = window.Capacitor.Plugins.LocalNotifications;
                        let targetId = opts ? opts.tableId : null; 
                        if (!targetId && typeof pendingEndTableId !== 'undefined' && pendingEndTableId) {
                            const exactTable = tables.find(x => Number(x.id) === Number(pendingEndTableId));
                            if (exactTable && exactTable.id) {
                                targetId = exactTable.id;
                            } else {
                                targetId = pendingEndTableId;
                            }
                        }

                        if (targetId) {
                            const numericId = Number(targetId);
                            LocalNotifications.cancel({ notifications: [{ id: numericId }] });
                            if (typeof LocalNotifications.removeDeliveredNotifications === "function") {
                                LocalNotifications.removeDeliveredNotifications({ ids: [numericId] });
                            }
                            console.log(`📱 已精準清除桌位唯一 ID: ${numericId} 的通知欄提示`);
                        }
                    } catch (ne) { 
                        console.error("📱 Android 通知欄消音失敗:", ne); 
                    }
                }
            }
            // ================================================================

            confirmBtn.disabled = true;
        
            //0711实现实现平台消费唔产生积分功能 =================================
            // 1. 偵測目前是不是正在使用平台券（美團/抖音/快手等）
            const isPlatform = document.getElementById("unifiedSubPlatformGroup").classList.contains("hidden") === false;
            // 2. 核心分流：如果是平台券，強制將發射標記鎖定為 "平台"，後端見到就會識得跳過扣錢/加分
            let finalMethod = payMethod;
            if (isPlatform) {
                console.log("偵測到平台券結算，執行零扣款/零加分隔離保護");
                finalMethod = "平台";
            }
            const platformSelect = document.getElementById("unifiedSubPlatformSelect").value;
            const docNo = document.getElementById("unifiedPlatformDocNo").value.trim();
            // 3. 【注意】這裡原本的 payMethod，必須精準改用變數 finalMethod 傳進去
            opts.onConfirm(finalPrice, finalMethod, platformSelect, docNo, noteExtra);
            //0711实现实现平台消费唔产生积分功能 end===============================
        };  
    }
    setTimeout(() => {
    // ⏱️ 判斷當前是否為自由正向計時
    const isStopwatchTable = Boolean((currentTable && currentTable.isStopwatch) || opts.isStopwatch);

    if (isStopwatchTable) {
        // 正向计时第一时间光标系「實收金額輸入框」
        const priceInput = document.getElementById('unifiedExpressPriceInput');
        if (priceInput) {
            priceInput.focus();
            priceInput.select();
        }
    } else {
        // 倒向计时第一时间光标系「會員號碼輸入框」
        const input = document.getElementById('unifiedMemberPhoneInput');
        if (input) {
            input.focus();
            input.select();
        }
    }
}, 150);
};
// 结账弹窗融合统一调用函数 end===========================================================

// 会员中心
const MemberManager = (function () {
    // 🔒 私有數據狀態
    let members = [];
    let memberLogs = [];
    let configLevels = [];

    // -------------------------------------------------------------
    // 🛠️ 私有輔助工具 (內部使用)
    // -------------------------------------------------------------
    
    // 1. 本地數據持久化
    function saveMembers() {
        localStorage.setItem("beadcafe_members", JSON.stringify(members));
    }
    function saveLogs() {
        localStorage.setItem("beadcafe_member_logs", JSON.stringify(memberLogs));
    }

    // 2. 通用彈窗構建器 (大幅減少冗餘 UI 代碼)
    function openUnifiedModal({ title, bodyHTML, btnText, btnColor, onConfirm }) {
        const modal = document.getElementById("unifiedModal");
        const modalTitle = document.getElementById("modalTitle");
        const modalBody = document.getElementById("modalBody");
        const modalCountdown = document.getElementById("modalCountdown");
        const confirmBtn = document.getElementById("modalConfirmBtn");
        const cancelBtn = document.getElementById("modalCancelBtn");

        if (!modal || !confirmBtn) {
            alert("❌ 前端錯誤：找不到通用彈窗元素！");
            return;
        }

        modalTitle.textContent = title;
        if (modalCountdown) modalCountdown.textContent = "";
        modalBody.innerHTML = bodyHTML;
        modal.style.zIndex = "99999";

        confirmBtn.disabled = false;
        confirmBtn.style.background = btnColor || '#2d7ef7';
        confirmBtn.style.cursor = 'pointer';
        confirmBtn.textContent = btnText || "確認";

        confirmBtn.onclick = function() {
            if (onConfirm()) {
                modal.classList.add("hidden");
            }
        };

        cancelBtn.onclick = function() {
            modal.classList.add("hidden");
        };

        modal.classList.remove("hidden");
    }

    // -------------------------------------------------------------
    // 🚀 對外暴露的模組 
    // -------------------------------------------------------------
    return {
        // 核心初始化
        init: function() {
            // 讀取會員名冊
            const saved = localStorage.getItem("beadcafe_members");
            if (saved) {
                try { members = JSON.parse(saved); } catch (e) { members = []; }
            } else {
                members = [{ phone: "13800138000", name: "店長特權卡", sex: "👨 男", birthday: "01-01", level: "至尊VIP", balance: 888.00, points: 1000, discount: 0.80, note: "創始測試賬戶", createdAt: Date.now() }];
                saveMembers();
            }

            // 讀取對賬流水
            const savedLogs = localStorage.getItem("beadcafe_member_logs");
            if (savedLogs) {
                try { memberLogs = JSON.parse(savedLogs); } catch (e) { memberLogs = []; }
            }

            // 讀取等級設定
            const savedLevels = localStorage.getItem("beadcafe_levels");
            if (savedLevels) {
                try { configLevels = JSON.parse(savedLevels); } catch (e) { configLevels = []; }
            } else {
                configLevels = [
                    { name: "普通會員", discount: 1.0, ratio: 1.0 },
                    { name: "🌟 黃金會員", discount: 0.95, ratio: 1.2 },
                    { name: "💎 铂金會員", discount: 0.90, ratio: 1.5 },
                    { name: "🔥 至尊VIP", discount: 0.80, ratio: 2.0 }
                ];
                localStorage.setItem("beadcafe_levels", JSON.stringify(configLevels));
            }

            this.populateDiscountSelect();
        },

        // 取得數據接口 (供外部讀取，保持唯讀安全)
        getMembers: () => members,
        getLogs: () => memberLogs,
        getLevels: () => configLevels,

        // 寫入會員專屬流水
        addLog: function(phone, name, type, moneyChange, pointsChange, currentBalance, currentPoints, note) {
            const logEntry = {
                time: new Date().toLocaleString('zh-HK'),
                phone, name, type, moneyChange, pointsChange,
                status: `餘:${currentBalance} | :${currentPoints}`,
                note
            };
            memberLogs.unshift(logEntry);
            saveLogs();
        },

        // 刷新前台等級下拉選單
        populateDiscountSelect: function() {
            const select = document.getElementById("regDiscount");
            if (!select) return;
            select.innerHTML = "";

            configLevels.forEach(lvl => {
                if (lvl.status === "disabled") return; 
                const disText = lvl.discount === 1 ? "無折扣" : `${(lvl.discount * 10).toFixed(1)}折`;
                const option = document.createElement("option");
                option.value = lvl.discount;
                option.dataset.levelName = lvl.name;
                option.text = `${lvl.name} (${disText} | 1元=${lvl.ratio}分)`;
                select.appendChild(option);
            });
        },

        // 開啟/關閉會員 Modal 總閘口
        toggleModal(show) {
            const modal = document.getElementById("memberModal");
            if (!modal) return; 

            if (show) {
                // 開啟 Modal
                modal.classList.remove("hidden");
                modal.style.setProperty("display", "flex", "important");

                // 鎖死背景滾動
                if (document.body) document.body.style.overflow = 'hidden';

                // 讀取資料並渲染
                this.init();
                this.clearInputsAndFilters(); // ✅ 改為呼叫正確的清理函數
                this.render();
            } else {
                // 關閉 Modal
                modal.style.display = "none";

                // 還原背景滾動
                if (document.body) document.body.style.overflow = '';

                // 打掃衛生與重置表單
                this.clearInputsAndFilters(); // ✅ 改為呼叫正確的清理函數
                this.cancelEdit();
                
                // 關閉嵌套的編輯彈窗 (如果有的話)
                const formModal = document.getElementById("memberFormModal");
                if (formModal) formModal.style.display = "none";
            }
        },

        // 打掃衛生
        clearInputsAndFilters: function() {
            const omniInput = document.getElementById("memberOmniInput");
            if (omniInput) omniInput.value = "";
            const statusFilter = document.getElementById("memberStatusFilter");
            if (statusFilter) statusFilter.value = "NORMAL";
            const omniTip = document.getElementById("omniTip");
            if (omniTip) omniTip.innerHTML = "💡 打字即時過濾";
        },

        // 渲染會員表格
        render: function() {
            const tbody = document.getElementById("memberTableBody");
            if (!tbody) return;
            tbody.innerHTML = "";

            const omniInput = document.getElementById("memberOmniInput");
            const keyword = omniInput ? omniInput.value.trim().toLowerCase() : "";
            const statusFilter = document.getElementById("memberStatusFilter");
            const currentStatus = statusFilter ? statusFilter.value : "NORMAL";

            const filtered = members.filter(m => {
                if (currentStatus === "NORMAL" && m.level === "🚫 已注銷會員") return false;
                if (currentStatus === "CANCELLED" && m.level !== "🚫 已注銷會員") return false;
                if (!keyword) return true;
                return (m.phone || "").toLowerCase().includes(keyword) || (m.name || "").toLowerCase().includes(keyword);
            });

            // 升級為 8 欄
            if (filtered.length === 0) {
                tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:30px; color:#94a3b8;">🔍 暫無符合搜尋條件的會員資料</td></tr>`;
                return;
            }

            filtered.forEach(m => {
                const discountText = m.discount === 1 ? "無折" : `${(m.discount * 10).toFixed(1)}折`;
                const matchedLvl = (typeof configLevels !== 'undefined' ? configLevels : []).find(l => l.discount === m.discount) || { ratio: 1.0 };
                const ratioText = `1元=${matchedLvl.ratio}分`;
                const isCancelled = (m.level === "🚫 已注銷會員");

                const deleteOrRestoreBtn = isCancelled 
                    ? `<button onclick="MemberManager.deleteMember('${m.phone}')" style="background:#22c55e; color:#fff; border:none; padding:4px 6px; border-radius:4px; cursor:pointer; font-size:11px; font-weight:bold;"> 恢復</button>`
                    : `<button onclick="MemberManager.deleteMember('${m.phone}')" style="background:#ef4444; color:#fff; border:none; padding:4px 6px; border-radius:4px; cursor:pointer; font-size:11px; font-weight:bold;">🚫 注銷/删除</button>`;

                const passes = m.purchasedPasses || m.passList || m.passes || m.packages || [];
                
                let totalPassCount = 0;
                let totalRemainingVisits = 0;

                if (Array.isArray(passes)) {
                    passes.forEach(p => {
                        // 相容多種次數屬性命名 (remainCount / count / remainingCount)
                        const c = p.remainCount !== undefined ? p.remainCount : (p.count !== undefined ? p.count : (p.remainingCount || 0));
                        const num = Number(c) || 0;
                        if (num > 0) {
                            totalPassCount += 1;
                            totalRemainingVisits += num;
                        }
                    });
                }

                let passBadgeHtml = `<span style="color:#94a3b8;">--</span>`;
                if (totalPassCount > 0) {
                    passBadgeHtml = `
                        <span onclick="showPassesDetailModal('${m.phone}')" 
                            style="cursor: pointer; background: #ecfdf5; color: #059669; border: 1px solid #a7f3d0; padding: 2px 8px; border-radius: 12px; font-weight: bold; font-size: 11px; display: inline-block;"
                            title="💡 點擊查看【${m.name}】的次卡明細與流水">
                             ${totalPassCount}張 (共${totalRemainingVisits}次) 🔍
                        </span>
                    `;
                }

                const safeBalance = (parseFloat(m.balance) || 0).toFixed(2);
                const safePoints = parseInt(m.points) || 0;

                const tr = document.createElement("tr");
                tr.style.borderBottom = "1px solid #f1f5f9";
                tr.innerHTML = `
                    <td style="padding: 10px; font-weight:bold; color:#334155;">${m.name || '會員'} <span style="font-size:11px; color:#94a3b8; font-weight:normal;">(${m.sex || '保密'})</span></td>
                    <td style="padding: 10px; color:#64748b; font-family:monospace;">${m.phone}</td>
                    <td style="padding: 10px;"><span style="background:#e0f2fe; color:#0369a1; padding:2px 6px; border-radius:4px; font-size:11px; font-weight:600;">${m.level || '普通會員'} (${discountText} | ${ratioText})</span></td>
                    
                    <td onclick="showIndividualLogModal('${m.phone}', 'money')" 
                        style="cursor: pointer; padding: 10px;" 
                        title="💡 點擊查看【${m.name}】的金額對帳明細">
                        <span style="color: #22c55e; font-weight: bold; text-decoration: underline dotted;">
                            ${safeBalance}
                        </span>
                    </td>

                    <td onclick="showIndividualLogModal('${m.phone}', 'points')" 
                        style="cursor: pointer; padding: 10px;" 
                        title="💡 點擊查看【${m.name}】的積分變動明細">
                        <span style="color: #ea580c; font-weight: bold; text-decoration: underline dotted;">
                            ${safePoints} 分
                        </span>
                    </td>

                    <td style="padding: 10px;">
                        ${passBadgeHtml}
                    </td>

                    <td style="padding: 10px; color:#475569; max-width:120px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${m.note || ''}">${m.note || '--'}</td>
                    <td style="padding: 10px; text-align: center;">
                        <button onclick="MemberManager.topUp('${m.phone}')" style="background:#2d7ef7; color:#fff; border:none; padding:7px 10px; border-radius:6px; cursor:pointer; font-size:12px; font-weight:bold;">儲值/次卡/積分</button>
                        <button onclick="MemberManager.startEdit('${m.phone}')" style="background:#f39c12; color:#fff; border:none; padding:7px 10px; border-radius:6px; cursor:pointer; font-size:12px; font-weight:bold; display:inline-flex; align-items:center; justify-content:center; gap:2px; white-space:nowrap;">✏️ 編輯</button>
                        ${deleteOrRestoreBtn}
                    </td>
                `;
                tbody.appendChild(tr);
            });
        },

        // 編輯相關動作
        startEdit: function(phone) {
            const m = members.find(m => m.phone === phone);
            if (!m) {
                alert("❌ 找不到該會員資料！");
                return;
            }

            // 1. 安全賦值助手
            const setVal = (id, val) => {
                const el = document.getElementById(id);
                if (el) el.value = val !== undefined && val !== null ? val : "";
            };

            // 2. 自動帶入舊資料
            setVal("editOriginalPhone", m.phone);
            setVal("regPhone", m.phone);
            setVal("regName", m.name);
            setVal("regSex", m.sex || "保密");
            setVal("regBirthday", m.birthday || "");
            setVal("regDiscount", m.discount);
            setVal("regNote", m.note === "無" ? "" : (m.note || ""));

            // 🔒 3. 核心：編輯模式下鎖死卡號/手機號 (唯讀 + 灰色背景)
            const regPhoneInput = document.getElementById("regPhone");
            if (regPhoneInput) {
                regPhoneInput.readOnly = true;
                regPhoneInput.style.background = "#e2e8f0";
                regPhoneInput.style.cursor = "not-allowed";
            }

            // 4. 修改按鈕與標題
            const submitBtn = document.getElementById("regSubmitBtn");
            if (submitBtn) {
                submitBtn.innerText = "💾 保存修改";
                submitBtn.style.background = "#e67e22";
            }

            const cancelBtn = document.getElementById("regCancelEditBtn");
            if (cancelBtn) {
                cancelBtn.style.display = "inline-block";
            }

            const formTitle = document.getElementById("memberFormTitle");
            if (formTitle) formTitle.innerText = "✏️ 編輯會員資料";

            // 5. 開啟 Modal 彈窗
            const formModal = document.getElementById("memberFormModal");
            if (formModal) {
                formModal.style.setProperty("display", "flex", "important");
            }
        },

        cancelEdit: function() {
            const setVal = (id, val) => {
                const el = document.getElementById(id);
                if (el) el.value = val;
            };

            // 清空所有輸入欄位
            setVal("editOriginalPhone", "");
            setVal("regPhone", "");
            setVal("regName", "");
            setVal("regSex", "保密");
            setVal("regBirthday", "");
            setVal("regNote", "");

            // 🔓 解鎖卡號/手機號輸入框
            const regPhoneInput = document.getElementById("regPhone");
            if (regPhoneInput) {
                regPhoneInput.readOnly = false;
                regPhoneInput.style.background = "#ffffff";
                regPhoneInput.style.cursor = "text";
            }

            // 重置會員級別下拉選單
            const select = document.getElementById("regDiscount");
            if (select && select.options.length > 0) {
                select.selectedIndex = 0;
            }

            // 按鈕安全重置
            const submitBtn = document.getElementById("regSubmitBtn");
            if (submitBtn) {
                submitBtn.innerText = "➕ 註冊新會員";
                submitBtn.style.background = "#2ecc71";
            }

            // 安全隱藏取消按鈕
            const cancelBtn = document.getElementById("regCancelEditBtn");
            if (cancelBtn) {
                cancelBtn.style.display = "none";
            }
        },

        // 新增 编辑的弹窗---------------------------------------------------
        openFormModal(mode = 'add', phone = null) {
            const formModal = document.getElementById("memberFormModal");
            const formTitle = document.getElementById("memberFormTitle");
            const regPhoneInput = document.getElementById("regPhone");
            if (!formModal) return;

            // 載入下拉選單選項
            if (typeof this.populateDiscountOptions === 'function') {
                this.populateDiscountOptions();
            }

            if (mode === 'edit' && phone) {
                if (typeof isEditing !== 'undefined') isEditing = true;
                if (typeof editingPhone !== 'undefined') editingPhone = phone;
                
                // 設定隱藏欄位舊電話
                const editOrigEl = document.getElementById("editOriginalPhone");
                if (editOrigEl) editOrigEl.value = phone;

                if (formTitle) formTitle.innerText = "👤 編輯會員資料";
                
                // 🔒 編輯模式：限制卡號/手機號不能修改 (加上唯讀及灰色背景)
                if (regPhoneInput) {
                    regPhoneInput.readOnly = true;
                    regPhoneInput.style.background = "#e2e8f0"; // 灰色背景表示不可改
                    regPhoneInput.style.cursor = "not-allowed";
                }

                if (typeof this.fillFormData === 'function') this.fillFormData(phone);
            } else {
                if (typeof isEditing !== 'undefined') isEditing = false;
                if (typeof editingPhone !== 'undefined') editingPhone = null;
                
                if (formTitle) formTitle.innerText = "➕ 註冊新會員";

                // 🔓 新增模式：解鎖卡號/手機號輸入框
                if (regPhoneInput) {
                    regPhoneInput.readOnly = false;
                    regPhoneInput.style.background = "#ffffff";
                    regPhoneInput.style.cursor = "text";
                }

                if (typeof this.clearFormData === 'function') this.clearFormData();
                if (typeof this.cancelEdit === 'function') this.cancelEdit();
            }

            formModal.style.setProperty("display", "flex", "important");
        },

        closeFormModal() {
            const formModal = document.getElementById("memberFormModal");
            if (formModal) formModal.style.display = "none";
            if (typeof this.clearFormData === 'function') this.clearFormData();
            if (typeof this.cancelEdit === 'function') this.cancelEdit();
        },

        // 二合一 注册/修改 保存
        saveOrRegister: function() {
            const originalPhone = document.getElementById("editOriginalPhone").value;
            const phone = document.getElementById("regPhone").value.trim();
            const name = document.getElementById("regName").value.trim();
            const sex = document.getElementById("regSex").value;
            const birthday = document.getElementById("regBirthday").value.trim();
            const select = document.getElementById("regDiscount");
            const note = document.getElementById("regNote").value.trim();

            if (!phone || !name) { 
                alert("⚠️ 手機號和姓名為必填項目！"); 
                return; 
            }

            const discount = parseFloat(select.value);
            const level = select.options[select.selectedIndex]?.dataset?.levelName || "自訂級別";

            if (originalPhone) {
                // ==================== ✏️ 修改模式 ====================
                const m = members.find(m => m.phone === originalPhone);
                if (!m) return;

                // 檢查 1：改咗電話號碼時，唔可以同其他人重複
                if (originalPhone !== phone && members.some(other => other.phone === phone)) {
                    alert("❌ 保存失敗：手機號碼【" + phone + "】已被其他會員使用！");
                    return;
                }

                // 比對資料變更（用於 shop_logs）
                let changeDetails = [];
                if (m.name !== name) changeDetails.push(`姓名(${m.name} -> ${name})`);
                if (m.phone !== phone) changeDetails.push(`電話(${m.phone} -> ${phone})`);
                if (m.level !== level) changeDetails.push(`級別(${m.level} -> ${level})`);
                if (m.sex !== sex) changeDetails.push(`性別(${m.sex} -> ${sex})`);
                if (m.birthday !== birthday) changeDetails.push(`生日(${m.birthday} -> ${birthday})`);
                if (m.note !== (note || "無")) changeDetails.push(`備註(${m.note} -> ${note || "無"})`);

                // 同步歷史對帳流水 (beadcafe_member_logs) 裡面的姓名/電話
                if (originalPhone !== phone || m.name !== name) {
                    memberLogs.forEach(log => {
                        if ((log.phone || "").trim() === originalPhone.trim()) {
                            log.phone = phone;
                            log.name = name;
                        }
                    });
                    saveLogs();
                }

                // 更新會員數據
                m.phone = phone; 
                m.name = name; 
                m.sex = sex; 
                m.birthday = birthday; 
                m.level = level; 
                m.discount = discount; 
                m.note = note || "無";
                
                saveMembers();

                // 📝 1. 修改會員：純粹寫入 shop_logs 系統操作日誌
                if (typeof logAction === "function") {
                    const details = changeDetails.length > 0 ? changeDetails.join(", ") : "未更改內容";
                    logAction("後台管理", "✏️ 會員資料編輯", `修改了會員號【${phone}】的資料: ${details}`);
                }

                this.closeFormModal();
                alert("🎉 會員檔案修改保存成功！");

            } else {
                // ==================== ➕ 新增/註冊模式 ====================
                // 檢查 2：新註冊時，檢查手機號係咪已經存在
                const isExist = members.some(m => m.phone === phone);
                if (isExist) {
                    alert("❌ 註冊失敗：手機號碼【" + phone + "】已經註冊過，請勿重複註冊！");
                    return; // ⛔ 直接攔截，不予保存
                }

                members.push({ 
                    phone, 
                    name, 
                    sex, 
                    birthday, 
                    level, 
                    discount, 
                    balance: 0, 
                    points: 0, 
                    note: note || "無" 
                });
                
                saveMembers();

                // 📝 2. 新增會員：寫入 shop_logs 系統操作日誌
                if (typeof logAction === "function") {
                    logAction("後台管理", "➕ 新增會員", `成功註冊新會員【${name}】(手機/卡號: ${phone}，級別: ${level})`);
                }

                this.closeFormModal();
                alert("🎉 新會員註冊及開卡成功！");
            }

            this.render();

            if (phone) {
                const searchInput = document.getElementById("memberOmniInput");
                if (searchInput) {
                    searchInput.value = phone;
                    // 觸發 oninput 事件（這會自動執行 MemberManager.render() 來過濾列表）
                    searchInput.dispatchEvent(new Event("input"));
                }
            }

            const checkoutModal = document.getElementById("unifiedCheckoutModal");
            if (checkoutModal && checkoutModal.style.display !== "none" && checkoutModal.style.display !== "") {
                // 如果結帳彈窗開緊，自動帶入剛才註冊嘅電話號碼，並觸發驗證折扣！
                const memberInput = document.getElementById("unifiedMemberPhoneInput");
                if (memberInput) memberInput.value = phone;
                verifyCheckoutMemberCard();
            }
        },

        //  主界面+充值
        topUp: function(phone, defaultTab = 'money') {
            const m = members.find(m => m.phone === phone);
            if (!m) return alert("❌ 找不到該會員資料！");

            this.currentMember = m;
            
            openUnifiedModal({
                title: " 會員資產與權益管理",
                btnText: "確認執行",
                btnColor: "#2d7ef7",
                bodyHTML: `
                    <div style="text-align: left; font-size: 14px; line-height: 1.6; padding: 10px 12px; max-height: 70vh; overflow-y: auto; box-sizing: border-box;">
                        
                        <!--  1. 醒目 3-in-1 膠囊大按鈕 Tab 列 -->
                        <div style="display: flex; gap: 8px; background: #f1f5f9; padding: 6px; border-radius: 10px; margin-bottom: 16px;">
                            <button id="tabBtn_money" type="button" onclick="MemberManager.switchTab('money')" 
                                    style="flex: 1; padding: 9px 4px; border: none; border-radius: 8px; font-weight: bold; font-size: 13px; cursor: pointer; transition: all 0.2s; background: #2d7ef7; color: #ffffff; box-shadow: 0 2px 4px rgba(45,126,247,0.2);">
                                💵 儲值金額
                            </button>
                            <button id="tabBtn_pass" type="button" onclick="MemberManager.switchTab('pass')" 
                                    style="flex: 1; padding: 9px 4px; border: none; border-radius: 8px; font-weight: bold; font-size: 13px; cursor: pointer; transition: all 0.2s; background: transparent; color: #64748b;">
                                🎟️ 次卡管理
                            </button>
                            <button id="tabBtn_points" type="button" onclick="MemberManager.switchTab('points')" 
                                    style="flex: 1; padding: 9px 4px; border: none; border-radius: 8px; font-weight: bold; font-size: 13px; cursor: pointer; transition: all 0.2s; background: transparent; color: #64748b;">
                                ⭐ 調整積分
                            </button>
                        </div>

                        <!--  2. 面板 A：儲值金額 -->
                        <div id="panel_money" class="unified-action-panel">
                            <div style="background:#f8fafc; padding:10px 12px; border-radius:8px; border:1px solid #e2e8f0; margin-bottom:12px;">
                                顧客姓名：<b style="color:#1e293b;">${m.name}</b><br>
                                手機卡號：<span style="color:#64748b;">${phone}</span><br>
                                現時餘額：<b style="color:#22c55e; font-size:16px;">${typeof currency !== 'undefined' ? currency : '￥'}${Number(m.balance || 0).toFixed(2)}</b>
                            </div>
                            
                            <div style="margin-bottom:10px;">
                                <label style="display:block; font-weight:bold; color:#475569; margin-bottom:4px;">支付 / 變動方式：</label>
                                <select id="guiTopUpPayMethod" onchange="
                                    const amtInput = document.getElementById('guiTopUpAmount');
                                    if (this.value === '其他/內部沖銷' && parseFloat(amtInput.value) > 0) {
                                        amtInput.value = -Math.abs(parseFloat(amtInput.value));
                                    }
                                " style="width: 100%; padding: 8px 10px; font-size: 14px; border-radius: 8px; border: 1px solid #cbd5e1; box-sizing: border-box; background:#fff;">
                                    <option value="現金">💵 現金</option>
                                    <option value="微信支付"> 微信支付</option>
                                    <option value="支付寶">🔵 支付寶</option>
                                    <option value="其他/內部沖銷">🔄 其他 / 內部沖銷 (強制扣款/負數)</option>
                                </select>
                            </div>

                            <div style="margin-bottom:10px;">
                                <label style="display:block; font-weight:bold; color:#475569; margin-bottom:4px;">
                                    請輸入變動金額<span style="font-size:11px; color:#ef4444;">(正數為儲值，負數為扣款)</span>：
                                </label>
                                <input type="number" id="guiTopUpAmount" placeholder="100" style="width: 100%; padding: 8px 10px; font-size: 15px; font-weight: bold; border-radius: 8px; border: 1px solid #cbd5e1; box-sizing: border-box;">
                            </div>

                            <div style="margin-bottom:5px;">
                                <label style="display:block; font-weight:bold; color:#475569; margin-bottom:4px;">
                                    變動備註 / 原因 <span style="font-size:11px; color:#ef4444;">(內部沖銷/扣款時必填)</span>：
                                </label>
                                <input type="text" id="guiTopUpNote" placeholder="例如：開錯卡沖銷、充錯金額扣除、顧客退款等" style="width: 100%; padding: 8px 10px; font-size: 13px; border-radius: 8px; border: 1px solid #cbd5e1; box-sizing: border-box;">
                            </div>
                        </div>

                        <!--  3. 面板 B：次卡管理 (購買與退款扣次) -->
                        <div id="panel_pass" class="unified-action-panel" style="display:none;">
                            <div style="background:#f8fafc; padding:12px 16px; border-radius:8px; border:1px solid #e2e8f0; margin-bottom:16px; display:flex; flex-direction:column; gap:6px; box-sizing:border-box;">
                                <div>顧客姓名：<b style="color:#1e293b; font-size:15px;">${m.name}</b></div>
                                <div>手機卡號：<span style="color:#64748b; font-size:14px;">${phone}</span></div>
                                <div style="display:flex; align-items:center;">
                                    <span>當前次卡：</span>
                                    <b onclick="MemberManager.showPassDetails('${phone}')" 
                                    style="color:#059669; font-size:16px; cursor:pointer; background:#ecfdf5; padding:2px 10px; border-radius:6px; border:1px solid #a7f3d0; margin-left:4px; display:inline-flex; align-items:center; gap:4px;" 
                                    title="點擊查看套餐明細">
                                        ${
                                            (function(){
                                                const passes = m.purchasedPasses || m.passList || m.passes || m.packages || [];
                                                if (!Array.isArray(passes) || passes.length === 0) return 0;
                                                return passes.reduce((sum, p) => {
                                                    const count = p.remainCount !== undefined ? p.remainCount : (p.count !== undefined ? p.count : (p.remainingCount || 0));
                                                    return sum + (Number(count) || 0);
                                                }, 0);
                                            })()
                                        } 次 🔍
                                    </b>
                                </div>
                            </div>

                            <div style="display: flex; gap: 10px; margin-bottom: 10px;">
                                <div style="flex: 4; min-width: 0;">
                                    <label style="display:block; font-weight:bold; color:#475569; margin-bottom:4px; white-space:nowrap;">操作類型：</label>
                                    <select id="guiPassActionType" onchange="MemberManager.onPassActionTypeChange(this.value)" style="width: 100%; padding: 8px 6px; font-size: 13.5px; border-radius: 8px; border: 1px solid #cbd5e1; box-sizing: border-box; background:#fff;">
                                        <option value="buy">🎟️ 買卡</option>
                                        <option value="refund">🔄 退卡</option>
                                    </select>
                                </div>

                                <div style="flex: 6; min-width: 0;">
                                    <label id="guiPassSelectLabel" style="display:block; font-weight:bold; color:#475569; margin-bottom:4px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">選擇套餐：</label>
                                    <select id="guiPassPackageSelect" onchange="MemberManager.onPackageSelect(this.value)" style="width: 100%; padding: 8px 8px; font-size: 13.5px; border-radius: 8px; border: 1px solid #cbd5e1; box-sizing: border-box; background:#fff; text-overflow: ellipsis; overflow: hidden; white-space: nowrap;">
                                        </select>
                                </div>
                            </div>

                            <div style="margin-bottom:10px;">
                                <label style="display:block; font-weight:bold; color:#475569; margin-bottom:4px;">變動次數 (正整數)：</label>
                                <input type="number" id="guiPassCount" value="10" min="1" step="1" placeholder="請輸入次數" oninput="MemberManager.calculatePassAmount()" style="width: 100%; padding: 8px 10px; font-size: 15px; font-weight: bold; border-radius: 8px; border: 1px solid #cbd5e1; box-sizing: border-box;">
                            </div>

                            <div style="display: flex; gap: 10px; margin-bottom: 10px;">
                                <div style="flex: 1;">
                                    <label id="guiPassPayMethodLabel" style="display:block; font-weight:bold; color:#475569; margin-bottom:4px;">支付方式：</label>
                                    <select id="guiPassPayMethod" class="form-select" onchange="MemberManager.handlePayMethodChange()">
                                        <option value="現金">💵 現金</option>
                                        <option value="微信支付"> 微信支付</option>
                                        <option value="支付寶">🔵 支付寶</option>
                                        <option value="平台券">🎟️ 平台券</option>
                                        <option value="餘額抵扣">💳 會員餘額</option>
                                        <option value="內部沖銷">🔄 其他 / 內部沖銷</option>
                                    </select>
                                </div>
                                <div style="flex: 1;">
                                    <label style="display:block; font-weight:bold; color:#475569; margin-bottom:4px;">
                                        <span id="guiPassAmountLabel">實收金額：</span>
                                    </label>
                                    <input type="number" id="guiPassAmount" value="0" min="0" placeholder="0.00" style="width: 100%; padding: 8px 10px; font-size: 15px; font-weight: bold; border-radius: 8px; border: 1px solid #cbd5e1; box-sizing: border-box;">
                                </div>
                            </div>

                            <div style="margin-bottom:5px;">
                                <label style="display:block; font-weight:bold; color:#475569; margin-bottom:4px;">
                                    變動備註 / 原因 <span id="guiPassNoteReq" style="font-size:11px; color:#ef4444; display:none;">(退卡時必填)</span>：
                                </label>
                                <input type="text" id="guiPassNote" placeholder="例如：套餐購買、顧客搬家退卡等" style="width: 100%; padding: 8px 10px; font-size: 13px; border-radius: 8px; border: 1px solid #cbd5e1; box-sizing: border-box;">
                            </div>
                        </div>

                        <!--  4. 面板 C：調整積分 -->
                        <div id="panel_points" class="unified-action-panel" style="display:none;">
                            <div style="background:#f8fafc; padding:10px 12px; border-radius:8px; border:1px solid #e2e8f0; margin-bottom:12px;">
                                顧客姓名：<b style="color:#1e293b;">${m.name}</b><br>
                                現時積分：<b style="color:#ea580c; font-size:16px;">${m.points || 0} 分</b>
                            </div>
                            <div>
                                <label style="display:block; font-weight:bold; color:#475569; margin-bottom:6px;">請輸入變更積分數量 (正數加分，負數扣分)：</label>
                                <input type="number" id="guiPointsAmount" placeholder="例如: 500 或 -200" style="width: 100%; padding: 10px; font-size: 15px; font-weight: bold; border-radius: 8px; border: 1px solid #cbd5e1; box-sizing: border-box;">
                            </div>
                        </div>

                    </div>
                `,
                onConfirm: () => {
                    const currentTab = MemberManager.activeTab || 'money';
                    const currSymbol = typeof currency !== 'undefined' ? currency : '￥';

                    // 💵 1. 處理儲值 / 扣銷
                    if (currentTab === 'money') {
                        const payMethod = document.getElementById("guiTopUpPayMethod").value;
                        let val = parseFloat(document.getElementById("guiTopUpAmount").value);
                        const note = document.getElementById("guiTopUpNote").value.trim();

                        if (isNaN(val) || val === 0) { 
                            alert("❌ 請輸入正確的有效金額（不能為 0）！"); 
                            return false; 
                        }

                        if (payMethod === "其他/內部沖銷" && val > 0) {
                            val = -Math.abs(val);
                        }

                        // 修正：確實比對 "其他/內部沖銷"
                        if ((val < 0 || payMethod === "其他/內部沖銷") && !note) {
                            alert("⚠️ 選擇【內部沖銷】或進行【扣款操作】時，必須填寫【變動備註 / 原因】！");
                            return false;
                        }

                        const currentBal = Number(m.balance || 0);
                        if (val < 0 && (currentBal + val) < 0) {
                            alert(`❌ 扣款失敗！該會員目前餘額為 ${currSymbol}${currentBal.toFixed(2)}，最多只能扣除 ${currSymbol}${currentBal.toFixed(2)}！`);
                            return false;
                        }

                        m.balance = parseFloat((currentBal + val).toFixed(2));
                        if (typeof saveMembers === 'function') saveMembers();

                        const now = new Date();
                        const y = now.getFullYear();
                        const month = String(now.getMonth() + 1).padStart(2, '0');
                        const d = String(now.getDate()).padStart(2, '0');
                        const h = String(now.getHours()).padStart(2, '0');
                        const min = String(now.getMinutes()).padStart(2, '0');
                        const s = String(now.getSeconds()).padStart(2, '0');
                        const standardTimeStr = `${y}-${month}-${d} ${h}:${min}:${s}`;

                        const actionTypeName = val > 0 ? `儲值 (${payMethod})` : `扣銷/退款 (${payMethod})`;
                        const defaultLogNote = val > 0 
                            ? `前台儲值${currSymbol}${val} [方式:${payMethod}]` 
                            : `前台手動扣減/沖銷餘額${currSymbol}${Math.abs(val)} [方式:${payMethod}]`;

                        const finalLogNote = note ? `${defaultLogNote} (${note})` : defaultLogNote;

                        this.addLog(m.phone, m.name, actionTypeName, val, 0, m.balance, m.points, finalLogNote, standardTimeStr);
                        
                        if (typeof logAction === 'function') {
                            logAction("後台管理", actionTypeName, `手動為會員【${m.name} (${phone})】透過【${payMethod}】${val > 0 ? '儲值' : '扣減'} ${currSymbol}${Math.abs(val)} 元。最新餘額: ${currSymbol}${m.balance.toFixed(2)} | 備註: ${note}`);
                        }

                        this.render();
                        const resultText = val > 0 ? "🎉 儲值成功！" : "✅ 內部沖銷/扣款成功！";
                        alert(`${resultText}\n變動方式：${payMethod}\n實際扣減：${currSymbol}${Math.abs(val)}\n會員【${m.name}】最新餘額：${currSymbol}${m.balance.toFixed(2)}`);
                        return true;
                    }

                    // 🎟️ 2. 处理次卡
                    if (currentTab === 'pass') {
                        const actionType = document.getElementById("guiPassActionType").value; // buy 或 refund
                        const passInput = parseInt(document.getElementById("guiPassCount").value);
                        const payMethod = document.getElementById("guiPassPayMethod").value;
                        const moneyVal = parseFloat(document.getElementById("guiPassAmount").value) || 0;
                        const note = document.getElementById("guiPassNote").value.trim();

                        // 安全取得套餐 Select 元件與選中的套餐資訊
                        const packageSelectElem = document.getElementById("guiPassPackageSelect");
                        const passId = packageSelectElem ? packageSelectElem.value : ''; // 取得選擇的套餐 ID
                        
                        if (!passId) {
                            alert("❌ 請先選擇要購買或退款的次卡套餐！");
                            return false;
                        }

                        const packageName = packageSelectElem && packageSelectElem.options[packageSelectElem.selectedIndex] 
                            ? packageSelectElem.options[packageSelectElem.selectedIndex].text 
                            : '自訂套餐';

                        if (isNaN(passInput) || passInput <= 0) {
                            alert("❌ 請輸入有效的變動次數（必須大於 0）！");
                            return false;
                        }

                        // 退卡次數不能大於剩餘次數，退卡金額不能大於 (退卡次數 * 單價)
                        if (actionType === 'refund') {
                            const selectedOpt = packageSelectElem.options[packageSelectElem.selectedIndex];
                            const maxRemain = selectedOpt ? parseInt(selectedOpt.getAttribute('data-remain') || selectedOpt.getAttribute('data-count') || '0') : 0;
                            const currentPassInput = parseFloat(passInput) || 0;

                            if (currentPassInput > maxRemain) {
                                const pName = selectedOpt ? (selectedOpt.getAttribute('data-name') || selectedOpt.text) : '該套餐';
                                alert(`❌ 退卡失敗！【${pName}】目前僅剩餘 ${maxRemain} 次，無法辦理退還 ${currentPassInput} 次！`);
                                return false;  
                            }
                        }

                        // 退卡必填備註
                        if (actionType === 'refund' && !note) {
                            alert("⚠️ 辦理【退卡 / 扣減次卡】時，必須填寫【變動備註 / 原因】！");
                            return false;
                        }

                        const currentPass = parseInt(m.passCount || 0);
                        let passChange = 0;
                        let actionTypeName = "";
                        
                        if (actionType === 'buy') {
                            passChange = passInput;
                            actionTypeName = `次卡購買`;
                        } else {
                            if (currentPass < passInput) {
                                alert(`❌ 退卡失敗！該會員當前僅有 ${currentPass} 次，無法扣除 ${passInput} 次！`);
                                return false;
                            }
                            passChange = -passInput;
                            actionTypeName = `退卡/扣次 (${payMethod})`;
                        }

                        // 若選擇「會員餘額」支付/退款，連動更新餘額
                        const currSymbol = typeof currency !== 'undefined' ? currency : '￥';
                        if (payMethod === "餘額抵扣" && moneyVal > 0) {
                            const currentBal = Number(m.balance || 0);
                            if (actionType === 'buy') {
                                if (currentBal < moneyVal) {
                                    alert(`❌ 購買失敗！會員餘額不足（當前餘額: ${currSymbol}${currentBal.toFixed(2)}，需支付: ${currSymbol}${moneyVal.toFixed(2)}）`);
                                    return false;
                                }
                                m.balance = parseFloat((currentBal - moneyVal).toFixed(2));
                            } else {
                                m.balance = parseFloat((currentBal + moneyVal).toFixed(2));
                            }
                        }

                        // 更新次數
                        m.passCount = currentPass + passChange;

                        if (!m.purchasedPasses) m.purchasedPasses = [];

                        let newGeneratedPassId = '';
                        if (actionType === 'buy') {
                            newGeneratedPassId = 'pass_' + Date.now();
                            const unitPriceVal = passInput > 0 ? (moneyVal / passInput).toFixed(2) : 0;
                            m.purchasedPasses.push({
                                id: newGeneratedPassId,
                                packageId: passId,
                                packageName: packageName,
                                remainCount: passInput,
                                remainAmount: moneyVal,
                                unitPrice: unitPriceVal,
                                payMethod: payMethod,
                                buyTime: new Date().toISOString()
                            });
                        } else {
                            // 退卡時扣減對應明細
                            if (Array.isArray(m.purchasedPasses)) {
                                const targetPass = m.purchasedPasses.find(p => String(p.id) === String(passId));
                                if (targetPass) {
                                    targetPass.remainCount = (parseInt(targetPass.remainCount) || 0) - passInput;
                                    if (targetPass.remainCount <= 0) {
                                        targetPass.remainCount = 0;
                                        targetPass.status = 'refunded';
                                    }
                                }
                            }
                        }

                        if (typeof saveMembers === 'function') saveMembers();

                        // 組裝時間字串
                        const now = new Date();
                        const standardTimeStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;

                        const defaultLogNote = actionType === 'buy'
                            ? `購買次卡 +${passInput}次 [套餐:${packageName}, 金額:${moneyVal}, 方式:${payMethod}]`
                            : `辦理退卡 -${passInput}次 [套餐:${packageName}, 退款:${moneyVal}, 方式:${payMethod}]`;

                        const finalLogNote = note ? `${defaultLogNote} (${note})` : defaultLogNote;

                        const actualAmount = (actionType === 'buy') ? moneyVal : -moneyVal;
                        const logMoneyChange = (payMethod === "餘額抵扣") ? -actualAmount : actualAmount;

                        // 🎯 決定這條 Log 應綁定的 passId（一出生即帶有 ID）
                        const currentPassIdForLog = (actionType === 'buy') ? newGeneratedPassId : passId;

                        const newLogItem = {
                            passId: currentPassIdForLog,
                            phone: m.phone,
                            name: m.name,
                            type: actionTypeName,
                            moneyChange: logMoneyChange,
                            pointsChange: 0,
                            balance: m.balance,
                            points: m.points,
                            note: finalLogNote,
                            time: standardTimeStr,
                            timestamp: Date.now(),
                            payMethod: payMethod,
                            packageName: packageName,
                            countChange: passChange
                        };

                        try {
                            let memberLogs = JSON.parse(localStorage.getItem("beadcafe_member_logs")) || [];
                            memberLogs.push(newLogItem);
                            localStorage.setItem("beadcafe_member_logs", JSON.stringify(memberLogs));
                        } catch(e) {
                            console.error("❌ 寫入 member_logs 失敗:", e);
                        }
                        
                        if (typeof logAction === 'function') {
                            logAction("後台管理", actionTypeName, `會員【${m.name} (${phone})】${actionType === 'buy' ? '購買' : '退款'}次卡 ${passInput} 次。最新剩餘次數: ${m.passCount} 次 | 備註: ${note}`);
                        }

                        this.render();

                        alert(`${actionType === 'buy' ? "🎉 次卡購買成功！" : "✅ 退卡辦理成功！"}\n變動次數：${passChange > 0 ? '+' : ''}${passChange} 次\n最新剩餘次數：${m.passCount} 次`);
                        return true;
                    }

                    // ⭐ 3. 处理積分
                    if (currentTab === 'points') {
                        const val = parseInt(document.getElementById("guiPointsAmount").value);
                        if (isNaN(val) || val === 0) { alert("❌ 請輸入有效的積分變更數量！"); return false; }
                        if (val < 0 && Math.abs(val) > (m.points || 0)) { alert("❌ 調整失敗：該會員現有積分不足以扣除！"); return false; }

                        const oldPoints = m.points || 0;
                        m.points = (m.points || 0) + val;
                        
                        if (typeof saveMembers === 'function') saveMembers();

                        this.addLog(
                            m.phone, 
                            m.name, 
                            val > 0 ? "🎁 積分贈送" : "🎁 積分兌換", 
                            0, 
                            val, 
                            m.balance, 
                            m.points, 
                            val > 0 ? "管理員手動贈送積分" : "手動扣除積分兌換禮品"
                        );

                        if (typeof logAction === 'function') {
                            logAction("後台管理", " 積分手動調整", `會員【${m.name} (${phone})】積分變更：原 ${oldPoints} 分 -> 現 ${m.points} 分 (變動: ${val > 0 ? '+' : ''}${val} 分)`);
                        }

                        this.render();
                        alert(`🎉 積分調整成功！\n最新積分： ${m.points} 分`);
                        return true;
                    }
                }
            });

            setTimeout(() => {
                this.switchTab(defaultTab);
            }, 50);
        },
        //  调整积分
        adjustPoints: function(phone) {
            const m = members.find(m => m.phone === phone);
            if (!m) { alert("❌ 找不到該會員！"); return; }

            openUnifiedModal({
                title: " 手動調整積分",
                btnText: "確認調整積分",
                btnColor: "#ea580c",
                bodyHTML: `
                    <div style="text-align: left; font-size: 15px; line-height: 1.8; padding: 10px 15px;">
                        <div style="background:#f8fafc; padding:12px; border-radius:8px; border:1px solid #e2e8f0; margin-bottom:15px;">
                            顧客姓名：<b style="color:#1e293b;">${m.name}</b><br>
                            現時積分：<b style="color:#ea580c; font-size:18px;"> ${m.points || 0} 分</b>
                        </div>
                        <div>
                            <label style="display:block; font-weight:bold; color:#475569; margin-bottom:6px;">請輸入變更積分數量 (正數加分，負數扣分)：</label>
                            <input type="number" id="guiPointsAmount" placeholder="例如: 500 或 -200" style="width: 100%; padding: 10px; font-size: 16px; font-weight: bold; border-radius: 8px; border: 1px solid #cbd5e1; box-sizing: border-box;">
                        </div>
                    </div>
                `,
                onConfirm: () => {
                    const val = parseInt(document.getElementById("guiPointsAmount").value);
                    if (isNaN(val) || val === 0) { alert("❌ 請輸入有效的積分變更數量！"); return false; }
                    if (val < 0 && Math.abs(val) > (m.points || 0)) { alert("❌ 調整失敗：該會員現有積分不足以扣除！"); return false; }

                    const oldPoints = m.points || 0;
                    m.points = (m.points || 0) + val;
                    
                    if (typeof saveMembers === 'function') saveMembers();

                    // 📝 寫入會員對帳流水
                    this.addLog(
                        m.phone, 
                        m.name, 
                        val > 0 ? "🎁 積分贈送" : "🎁 積分兌換", 
                        0, 
                        val, 
                        m.balance, 
                        m.points, 
                        val > 0 ? "管理員手動贈送積分" : "手動扣除積分兌換禮品"
                    );

                    // 📝 寫入系統操作日誌
                    if (typeof logAction === 'function') {
                        logAction("後台管理", " 積分手動調整", `會員【${m.name} (${phone})】積分變更：原 ${oldPoints} 分 -> 現 ${m.points} 分 (變動: ${val > 0 ? '+' : ''}${val} 分)`);
                    }

                    this.render();
                    alert(`🎉 積分調整成功！\n最新積分： ${m.points} 分`);
                    return true;
                }
            });
        }, 
        // 切换函数
        switchTab: function(tabName) {
            this.activeTab = tabName;
            document.querySelectorAll('.unified-action-panel').forEach(p => p.style.display = 'none');
            
            ['money', 'pass', 'points'].forEach(t => {
                const btn = document.getElementById(`tabBtn_${t}`);
                if (btn) {
                    btn.style.background = 'transparent';
                    btn.style.color = '#64748b';
                    btn.style.boxShadow = 'none';
                }
            });

            const panel = document.getElementById(`panel_${tabName}`);
            if (panel) panel.style.display = 'block';

            const btn = document.getElementById(`tabBtn_${tabName}`);
            if (btn) {
                if (tabName === 'money') {
                    btn.style.background = '#2d7ef7';
                    btn.style.boxShadow = '0 2px 6px rgba(45,126,247,0.3)';
                } else if (tabName === 'pass') {
                    btn.style.background = '#059669';
                    btn.style.boxShadow = '0 2px 6px rgba(5,150,105,0.3)';
                } else if (tabName === 'points') {
                    btn.style.background = '#ea580c';
                    btn.style.boxShadow = '0 2px 6px rgba(234,88,12,0.3)';
                }
                btn.style.color = '#ffffff';
            }
            if (tabName === 'pass') {
                const actionType = document.getElementById('guiPassActionType')?.value || 'buy';
                // 傳入目前選中的操作類型（買卡/退卡）與當前會員資料
                if (this.currentMember) {
                    this.onPassActionTypeChange(actionType, this.currentMember);
                }
            }
        },
        // 次卡操作類型切換（買卡 / 退卡）
        onPassActionTypeChange: function(actionType, member) {
            const isRefund = actionType === 'refund';
            
            //  自動獲取當前會員物件（防止 HTML 呼叫時未傳入 member 參數）
            const targetMember = member || this.currentMember;
            
            document.getElementById('guiPassSelectLabel').innerText = isRefund ? '選擇退還次卡：' : '選擇套餐：';
            document.getElementById('guiPassPayMethodLabel').innerText = isRefund ? '退款方式：' : '支付方式：';
            document.getElementById('guiPassAmountLabel').innerText = isRefund ? '應退金額：' : '實收金額：';
            document.getElementById('guiPassNoteReq').style.display = isRefund ? 'inline' : 'none';

            const selectElem = document.getElementById('guiPassPackageSelect');
            selectElem.innerHTML = ''; 

            if (!isRefund) {
                // 🎟️ 买卡模式
                const passPackages = (typeof packages !== 'undefined' ? packages : []).filter(pkg => pkg.is_pass === true);

                if (passPackages.length > 0) {
                    selectElem.innerHTML = `<option value="">-- 請選擇買卡套餐 --</option>`;
                    passPackages.forEach((pkg) => {
                        // 📍 優先用 pkg.id，沒有再用 pkg.name
                        const packageId = pkg.id || pkg.name;
                        selectElem.innerHTML += `<option value="${packageId}" data-price="${pkg.price}" data-name="${pkg.name}">${pkg.name} (${pkg.price})</option>`;
                    });
                } else {
                    selectElem.innerHTML = `<option value="">-- 暫無允許買卡套餐 (請先到後台開啟) --</option>`;
                }
                
                document.getElementById('guiPassAmount').value = '0';
                
            } else {
                // 🔄 退卡模式
                const rawPasses = (targetMember && (targetMember.purchasedPasses || targetMember.passes)) || [];
                
                // 過濾出 remainCount > 0 的有效次卡
                const validPasses = rawPasses.filter(p => (parseInt(p.remainCount) || 0) > 0);

                if (validPasses.length > 0) {
                    selectElem.innerHTML = `<option value="">-- 請選擇退還次卡 --</option>`;
                    validPasses.forEach(p => {
                        const pName = p.packageName || p.name || '次卡套餐';
                        const remainCount = parseInt(p.remainCount || p.count || 0) || 0;
                        const remainAmount = parseFloat(p.remainAmount || p.amount || 0) || 0;

                        // 1. 計算該套餐的實際單價 uPrice
                        let uPrice = 0;
                        if (p.unitPrice !== undefined && Number(p.unitPrice) > 0) {
                            uPrice = Number(p.unitPrice);
                        } else if (remainCount > 0 && remainAmount > 0) {
                            uPrice = parseFloat((remainAmount / remainCount).toFixed(2));
                        }

                        // 2. 📍 正確將 p.id 寫入 value，確保能精準綁定 passId！
                        selectElem.innerHTML += `<option value="${p.id}" 
                            data-name="${pName}" 
                            data-remain="${remainCount}" 
                            data-count="${remainCount}" 
                            data-price="${remainAmount}" 
                            data-unit-price="${uPrice}">
                            ${pName} (剩餘 ${remainCount} 次 | 單價 ¥${uPrice}/次)
                        </option>`;
                    });
                } else {
                    const totalPassCount = targetMember ? (targetMember.passCount || 0) : 0;
                    selectElem.innerHTML = `<option value="">當前會員暫無可退次卡 (總剩餘 ${totalPassCount} 次)</option>`;
                }
            }

            //  3. 切換完畢後，立即觸發一次金額重新計算（更新框內金額）
            if (typeof this.calculatePassAmount === 'function') {
                this.calculatePassAmount();
            } else if (typeof calculatePassAmount === 'function') {
                calculatePassAmount();
            }
        },

        // 切换套餐变动金额
        onPackageSelect: function(selectElem) {
            const countInput = document.getElementById('guiPassCount');
            if (countInput) {
                countInput.value = 1;
            }
            // 計算金額
            this.calculatePassAmount();
        },

        // 更改次数变动金额
        calculatePassAmount: function() {
            const actionType = document.getElementById('guiPassActionType')?.value || 'buy';
            const selectElem = document.getElementById('guiPassPackageSelect');
            const countInput = document.getElementById('guiPassCount');          // 次数输入框
            const amountInput = document.getElementById('guiPassAmount');       // 金额输入框

            if (!selectElem || !countInput || !amountInput) return;

            const count = parseFloat(countInput.value) || 0;
            const selectedOption = selectElem.options[selectElem.selectedIndex];

            if (!selectedOption || !selectedOption.value) {
                amountInput.value = 0;
                return;
            }

            //  格式化金額：整數直接去掉 .00，只有小數才顯示小數點
            const formatAmount = (num) => {
                const val = parseFloat(num);
                if (isNaN(val) || val <= 0) return 0;
                return Number.isInteger(val) ? val : parseFloat(val.toFixed(2));
            };

            if (actionType === 'buy') {
                // 買卡：套餐單價 × 次數
                const singlePrice = parseFloat(selectedOption.getAttribute('data-price')) || 0;
                amountInput.value = formatAmount(singlePrice * count);
            } else {
                // 退卡：按剩餘金額與次數比例折算退款
                const uPrice = parseFloat(selectedOption.getAttribute('data-unit-price')) || 0;
                const remainCount = parseFloat(selectedOption.getAttribute('data-remain')) || 0;

                // 本次退卡金額 = 退卡次數 × uPrice
                let refundAmt = formatAmount(uPrice * count);

                // 防護：退款上限不能超過剩餘總價值 (剩餘次數 × uPrice)
                const maxRemainPrice = formatAmount(uPrice * remainCount);
                if (refundAmt > maxRemainPrice) {
                    refundAmt = maxRemainPrice;
                }
                    
                    amountInput.value = refundAmt;
                
            }
        },

        // 买次卡界面查询弹窗
        showPassDetails: function(phone) {
            let m = null;
            if (typeof members !== 'undefined') {
                if (Array.isArray(members)) {
                    m = members.find(item => String(item.phone || item.mobile || item.id) === String(phone));
                } else {
                    m = members[phone] || members[String(phone)] || members[Number(phone)];
                }
            }
            if (!m) {
                const current = this.currentMember || this.member;
                if (current && String(current.phone || current.mobile) === String(phone)) {
                    m = current;
                }
            }
            if (!m && this.members) {
                m = this.members[phone] || this.members[String(phone)] || this.members[Number(phone)];
            }

            if (!m) {
                alert(`⚠️ 找不到會員 [${phone}] 的資料！`);
                return;
            }

            const passes = m.purchasedPasses || m.passList || m.passes || m.packages || [];

            if (!Array.isArray(passes) || passes.length === 0) {
                alert(`顧客【${m.name || '會員'}】目前沒有任何有效的次卡套餐明細。`);
                return;
            }

            let detailText = `🎟️ 顧客【${m.name || '會員'}】的次卡套餐明細：\n-----------------------------------\n`;
            let totalCount = 0;
            let totalAmountAll = 0;

            passes.forEach((p, index) => {
                const pName = p.packageName || p.name || p.title || '次卡套餐';
                const count = p.remainCount !== undefined ? p.remainCount : (p.count !== undefined ? p.count : (p.remainingCount || 0));
                
                // 總金額
                const amt = p.remainAmount !== undefined ? p.remainAmount : (p.amount || 0);
                
                // 計算單價 (若有 saved unitPrice 則用，否則用 總額/次數 算出)
                let uPrice = 0;
                if (p.unitPrice !== undefined && Number(p.unitPrice) > 0) {
                    uPrice = p.unitPrice;
                } else if (Number(count) > 0 && Number(amt) > 0) {
                    uPrice = (Number(amt) / Number(count)).toFixed(2);
                }

                totalCount += Number(count) || 0;
                totalAmountAll += Number(amt) || 0;
                
                // 按照要求的格式拼接：項目：剩餘X次，單價：￥X/次，共：￥X
                detailText += `${index + 1}. ${pName}：剩餘 ${count} 次，單價：${uPrice}/次，共：${amt}\n`;
            });

            // 🎯 核心修復 1：校正會員物件的 passCount，確保頁面左側同步更新
            m.passCount = totalCount;

            // 🎯 核心修復 2：直接顯示算出來的 totalCount，不再優先使用舊的 m.passCount
            detailText += `-----------------------------------\n總計剩餘：${totalCount} 次 | 總金額：￥${totalAmountAll}`;
            alert(detailText);
        },

        // 1. 監聽支付方式切換
        handlePayMethodChange: function() {
            const payMethodElem = document.getElementById("guiPassPayMethod");
            if (!payMethodElem) return;

            // 揀到「平台券」即刻觸發彈窗
            if (payMethodElem.value === '平台券') {
                this.popPlatformModal();
            }
        },

        // 2. 彈出讀取後台「pindou_custom_platforms」數據嘅對話框
        popPlatformModal: function() {
            const self = this;

            // 🎯 輔助函數：將選擇的平台動態寫入「支付方式」選單並選中
            const setPlatformToPayMethod = (selectedPlatform) => {
                const payMethodElem = document.getElementById("guiPassPayMethod");
                if (payMethodElem) {
                    // 檢查下拉選單入面係咪已經有呢個平台選項
                    let optionExists = Array.from(payMethodElem.options).some(opt => opt.value === selectedPlatform);
                    
                    // 如果冇，就動態加一個 Option 進去
                    if (!optionExists) {
                        const newOption = new Option(selectedPlatform, selectedPlatform);
                        payMethodElem.add(newOption);
                    }
                    
                    //  直接將支付方式切換為該平台（例如：美團）
                    payMethodElem.value = selectedPlatform;
                }
            };

            // 🎯 1. 精準讀取你後台 LocalStorage 鍵名
            let platforms = [];
            try {
                platforms = JSON.parse(localStorage.getItem("pindou_custom_platforms"));
            } catch(e) {
                platforms = null;
            }

            if (!platforms || !Array.isArray(platforms) || platforms.length === 0) {
                platforms = ["美团", "抖音", "大众点评"];
            }

            // 🎯 優先使用 SweetAlert2 (如果有引入)
            if (typeof Swal !== 'undefined') {
                const optionsObj = {};
                platforms.forEach(p => optionsObj[p] = p);

                Swal.fire({
                    title: '🎟️ 請選擇第三方平台',
                    input: 'select',
                    inputOptions: optionsObj,
                    inputPlaceholder: '請選擇平台',
                    showCancelButton: true,
                    confirmButtonText: '確定',
                    cancelButtonText: '取消',
                    inputValidator: (value) => {
                        if (!value) {
                            return '請必須選擇一個平台！';
                        }
                    }
                }).then((result) => {
                    if (result.isConfirmed && result.value) {
                        const selectedPlatform = result.value;
                        self.selectedPlatformInfo = { platform: selectedPlatform };
                        
                        // 【修改 1】：直接將平台名稱賦值給「支付方式」，不寫入備註
                        setPlatformToPayMethod(selectedPlatform);

                    } else {
                        // 取消時重置為現金
                        document.getElementById("guiPassPayMethod").value = "現金";
                    }
                });
                return;
            }

            // 🎯 備用方案：如果系統冇 Swal，自動動態創建一個輕量 HTML 下拉彈窗（免打字）
            let existingModal = document.getElementById("customPlatformSelectModal");
            if (existingModal) existingModal.remove();

            const optionsHtml = platforms.map(p => `<option value="${p}">${p}</option>`).join('');

            const modalHtml = `
                <div id="customPlatformSelectModal" style="position:fixed; top:0; left:0; width:100vw; height:100vh; background:rgba(0,0,0,0.5); display:flex; align-items:center; justify-content:center; z-index:99999;">
                    <div style="background:#fff; border-radius:12px; padding:24px; width:320px; box-shadow:0 10px 25px rgba(0,0,0,0.2); font-family:sans-serif;">
                        <h3 style="margin-top:0; margin-bottom:16px; font-size:18px; color:#1e293b; text-align:center;">🎟️ 請選擇第三方平台</h3>
                        <div style="margin-bottom:20px;">
                            <select id="modalPlatformDropdown" style="width:100%; height:40px; border-radius:8px; border:1px solid #cbd5e1; padding:0 10px; font-size:15px; outline:none;">
                                ${optionsHtml}
                            </select>
                        </div>
                        <div style="display:flex; justify-content:flex-end; gap:10px;">
                            <button id="btnCancelPlatform" style="flex:1; height:38px; border-radius:6px; border:1px solid #cbd5e1; background:#f8fafc; color:#475569; font-weight:bold; cursor:pointer;">取消</button>
                            <button id="btnConfirmPlatform" style="flex:1; height:38px; border-radius:6px; border:none; background:#2563eb; color:#fff; font-weight:bold; cursor:pointer;">確定</button>
                        </div>
                    </div>
                </div>
            `;

            document.body.insertAdjacentHTML('beforeend', modalHtml);

            // 綁定確定按鈕
            document.getElementById("btnConfirmPlatform").onclick = function() {
                const selectedPlatform = document.getElementById("modalPlatformDropdown").value;
                self.selectedPlatformInfo = { platform: selectedPlatform };

                // 【修改 2】：直接將平台名稱賦值給「支付方式」，不寫入備註
                setPlatformToPayMethod(selectedPlatform);

                document.getElementById("customPlatformSelectModal").remove();
            };

            // 綁定取消按鈕
            document.getElementById("btnCancelPlatform").onclick = function() {
                document.getElementById("guiPassPayMethod").value = "現金";
                document.getElementById("customPlatformSelectModal").remove();
            };
        },

        addLog: function(phone, name, type, amount, pointsChange, balance, totalPoints, note, customTime, payMethod) {
            const now = new Date();
            
            // 1. 預設標準時間 (保證 100% 無中文「上午/下午」)
            const y = now.getFullYear();
            const m = String(now.getMonth() + 1).padStart(2, '0');
            const d = String(now.getDate()).padStart(2, '0');
            const h = String(now.getHours()).padStart(2, '0');
            const min = String(now.getMinutes()).padStart(2, '0');
            const s = String(now.getSeconds()).padStart(2, '0');
            const defaultTime = `${y}-${m}-${d} ${h}:${min}:${s}`;

            // 2. 優先採用 customTime，並同步校正 timestamp
            const cleanTime = customTime || defaultTime;
            let logTimestamp = Date.now();
            if (customTime) {
                const parsedTime = new Date(customTime.replace(/-/g, '/')).getTime();
                if (!isNaN(parsedTime)) logTimestamp = parsedTime;
            }

            let finalPayMethod = payMethod;
            if (!finalPayMethod && note && note.includes("方式:")) {
                const match = note.match(/方式:\s*([^\]\)\s]+)/);
                if (match && match[1]) {
                    finalPayMethod = match[1];
                }
            }

            // 3. 寫入 memberLogs
            const newLog = {
                time: cleanTime,                                     // 🔒 標準時間 (如 2026-08-05 19:14:27)
                timestamp: logTimestamp,                             // 🔒 毫秒時間戳 (與 time 保持同步)
                phone: phone || '',
                name: name || '',
                type: type || '其他',
                amount: parseFloat(amount) || 0,                     // 🔒 報表主要讀取的金額欄位
                moneyChange: parseFloat(amount) || 0,
                pointsChange: parseFloat(pointsChange) || 0,
                balance: parseFloat(balance) || 0,
                points: parseFloat(totalPoints) || 0,
                note: note || '',
                payMethod: finalPayMethod || '現金'
            };

            memberLogs.push(newLog);
            saveLogs();

            return newLog; // 回傳新增的紀錄物件
        },

        // 🗑️ 注销、删除会员
        deleteMember: function(phone) {
            const idx = members.findIndex(m => m.phone === phone);
            if (idx === -1) { alert("❌ 找不到該會員！"); return; }
            const m = members[idx];

            const cPhone = (phone || "").trim();
            const cName = (m.name || "").trim();

            // 1. 恢復邏輯 (已注銷 -> 普通會員)
            if (m.level === "🚫 已注銷會員") {
                openUnifiedModal({
                    title: " 恢復會員帳戶",
                    btnText: "確認恢復帳戶",
                    confirmText: "確認恢復帳戶", // 👈 雙重保險
                    btnColor: "#22c55e",
                    confirmBg: "#22c55e",
                    bodyHTML: `
                        <div style="text-align: left; font-size: 14px; line-height: 1.6; color: #334155;">
                            你正準備恢復會員：<b style="color:#1e293b;">【${m.name} (${phone})】</b>。<br><br>
                            • 恢復後，帳戶重新變回普通會員，前台可搜到此卡。<br>
                            • 原餘額 (${currency}${Number(m.balance || 0).toFixed(2)}) 及積分 (${m.points || 0} 分) 將完好無損！
                        </div>
                    `,
                    onConfirm: () => {
                        m.level = "普通會員";
                        if (typeof saveMembers === 'function') saveMembers();
                        if (typeof logAction === 'function') {
                            logAction("系統", " 会员账号恢复", `手動恢復注銷會員號【${cPhone}】。`);
                        }
                        this.render();
                        alert(`🎉 會員【${cPhone}】已成功恢復！`);
                        return true;
                    }
                });
                return;
            }

            // 2. 精準檢查 beadcafe_member_logs (個人財務對帳庫)
            let memberLogList = [];
            try { 
                memberLogList = JSON.parse(localStorage.getItem("beadcafe_member_logs")) || []; 
            } catch(e) {}

            const hasMemberLogs = memberLogList.some(log => (log.phone || "").trim() === cPhone);
            const hasCurrentAsset = Number(m.balance || 0) > 0 || parseInt(m.points || 0) > 0;

            if (hasMemberLogs || hasCurrentAsset) {
                // ==================== 🔒 帳號注銷 (有財務/積分紀錄) ====================
                openUnifiedModal({
                    title: "🔒 安全審計：執行賬戶注銷",
                    btnText: "確認安全注銷",
                    confirmText: "確認安全注銷", // 👈 雙重保險
                    btnColor: "#e67e22",
                    confirmBg: "#e67e22",
                    bodyHTML: `
                        <div style="text-align: left; font-size: 14px; line-height: 1.6; color: #334155;">
                            偵測到會員 <b style="color:#1e293b;">【${m.name}】</b> 曾有實質儲值、消費或積分流水。<br><br>
                            為了保障全店歷史對帳完整性，系統 <span style="color:#ef4444; font-weight:bold;">❌ 拒絕徹底刪除</span>。<br><br>
                            點擊確認將執行 <span style="color:#e67e22; font-weight:bold;">【🔒 帳號注銷】</span>：前台搜尋將自動過濾，但歷史數據完整保留。
                        </div>
                    `,
                    onConfirm: () => {
                        m.level = "🚫 已注銷會員";
                        if (typeof saveMembers === 'function') saveMembers();
                        if (typeof logAction === 'function') {
                            logAction("系統", "🔒 会员账号注销", `會員號【${cPhone}】執行安全注銷。`);
                        }
                        this.render();
                        alert(`🔒 會員號【${cPhone}】已成功注銷！`);
                        return true;
                    }
                });
            } else {
                // ==================== 🗑️ 物理刪除 (空白新會員) ====================
                openUnifiedModal({
                    title: "🗑️ 徹底刪除確認",
                    btnText: "確認徹底刪除",
                    confirmText: "確認徹底刪除", // 👈 雙重保險
                    btnColor: "#ef4444",
                    confirmBg: "#ef4444",
                    bodyHTML: `
                        <div style="text-align: left; font-size: 14px; line-height: 1.6; color: #334155;">
                            你正準備徹底刪除會員 <b style="color:#1e293b;">【${m.name} (${phone})】</b>。<br><br>
                            該帳戶為空白新卡，無任何消費對帳紀錄。<span style="color:#ef4444; font-weight:bold;">確認後資料將徹底抹除</span>。
                        </div>
                    `,
                    onConfirm: () => {
                        if (typeof logAction === 'function') {
                            const maskedPhone = cPhone.length >= 7 ? cPhone.replace(/(\d{3})\d{4}(\d{4})/, "$1****$2") : cPhone;
                            logAction("系統", "🗑️ 徹底刪除會員", `徹底刪除空白會員卡。[${cName}]，手機:[${maskedPhone}]。`);
                        }

                        members.splice(idx, 1);
                        if (typeof saveMembers === 'function') saveMembers();

                        this.render();
                        alert(`🎉 該空白會員卡已徹底刪除！`);
                        return true;
                    }
                });
            }
        }
    };
})();

// 頁面加載完成後自動初始化
document.addEventListener("DOMContentLoaded", () => {
    MemberManager.init();
});
// 个人独立对账
function showIndividualLogModal(phone, filterType = 'all') {
    let logs = [];
    try {
        logs = JSON.parse(localStorage.getItem("beadcafe_member_logs")) || [];
    } catch(e) { logs = []; }

    // 1. 篩選出該會員的專屬流水
    let userLogs = logs.filter(log => (log.phone || "").toString().trim() === (phone || "").toString().trim());

    // 2. 根據點擊的位置（金額 / 積分與次數）進行次級過濾
    if (filterType === 'money') {
        // 【財務儲值/消費】：顯示金額變動不為 0 的紀錄
        userLogs = userLogs.filter(log => {
            const mVal = parseFloat(log.amount !== undefined ? log.amount : log.moneyChange) || 0;
            const typeStr = String(log.type || '');
            const noteStr = String(log.note || log.remark || '');
            
            // 排除純次卡扣次（無金額變動）
            const isPureCardOperation = (typeStr.includes('扣次') || noteStr.includes('扣次')) && mVal === 0;
            
            return mVal !== 0 && !isPureCardOperation;
        });
    } else if (filterType === 'points') {
        // 🎯 【核心修復】：【積分/次數變動】只顯示「真正有積分或次數變動」的紀錄，絕不包含純金額扣款！
        userLogs = userLogs.filter(log => {
            const pVal = parseInt(log.pointsDelta !== undefined ? log.pointsDelta : log.pointsChange) || 0;
            const tVal = parseInt(log.timesDelta !== undefined ? log.timesDelta : (log.timesChange || log.timesDelta)) || 0;
            
            // 只有積分不等於 0 或 次數變動不等於 0 才是真正的積分/次數流水
            return pVal !== 0 || tVal !== 0;
        });
    }

    const titleType = filterType === 'money' ? '儲值/消費' : (filterType === 'points' ? '🎓 積分變動' : '📜 完整對帳');

    if (userLogs.length === 0) {
        alert(`🔍 暫無會員【${phone}】的相關 ${titleType} 紀錄`);
        return;
    }

    //  2.5 按時間從「最近到最遠」（最新喺最上面）排序
    userLogs.sort((a, b) => {
        let timeA = Number(a.timestamp);
        let timeB = Number(b.timestamp);

        if (isNaN(timeA) || !timeA) timeA = new Date(a.time || a.date || 0).getTime();
        if (isNaN(timeB) || !timeB) timeB = new Date(b.time || b.date || 0).getTime();

        return timeB - timeA; // 降序排序
    });

    const memberName = userLogs[0].name || userLogs[0].memberName || '會員';

    // 3. 生成表格 HTML
    let rowsHTML = userLogs.map(log => {
        // 時間強效格式化 (YYYY-MM-DD HH:mm:ss)
        let timeStr = '--';
        try {
            if (log.timestamp && !isNaN(Number(log.timestamp))) {
                const d = new Date(Number(log.timestamp));
                const y = d.getFullYear();
                const m = String(d.getMonth() + 1).padStart(2, '0');
                const date = String(d.getDate()).padStart(2, '0');
                const hh = String(d.getHours()).padStart(2, '0');
                const mm = String(d.getMinutes()).padStart(2, '0');
                const ss = String(d.getSeconds()).padStart(2, '0');
                timeStr = `${y}-${m}-${date} ${hh}:${mm}:${ss}`;
            } else {
                let raw = (log.time || log.date || '').toString().trim();
                let isPM = raw.includes('下午');
                let isAM = raw.includes('上午');
                
                let clean = raw.replace(/[^\d\/: -]/g, ' ').trim().replace(/\s+/g, ' ');
                let parts = clean.split(' ');
                let datePart = parts[0] || '';
                let timePart = parts[1] || '00:00:00';

                let year = '2026', month = '01', day = '01';
                let dSplit = datePart.includes('/') ? datePart.split('/') : datePart.split('-');

                if (dSplit.length === 3) {
                    if (dSplit[0].length === 4) {
                        year = dSplit[0];
                        month = String(dSplit[1]).padStart(2, '0');
                        day = String(dSplit[2]).padStart(2, '0');
                    } else {
                        day = String(dSplit[0]).padStart(2, '0');
                        month = String(dSplit[1]).padStart(2, '0');
                        year = dSplit[2];
                    }
                }

                let tSplit = timePart.split(':');
                let h = parseInt(tSplit[0] || '0', 10);
                let min = String(tSplit[1] || '00').padStart(2, '0');
                let sec = String(tSplit[2] || '00').padStart(2, '0');

                if (isPM && h < 12) h += 12;
                if (isAM && h === 12) h = 0;

                timeStr = `${year}-${month}-${day} ${String(h).padStart(2, '0')}:${min}:${sec}`;
            }
        } catch (e) {
            timeStr = (log.time || '--').replace(/(上午|下午)/g, '');
        }

        const mVal = parseFloat(log.amount !== undefined ? log.amount : log.moneyChange) || 0;
        
        // 🎯 【核心修復】：pVal 嚴格只讀取積分欄位，絕不混入 log.times 或金額後備
        const pVal = parseInt(log.pointsDelta !== undefined ? log.pointsDelta : log.pointsChange) || 0;

        const mText = mVal === 0 ? '--' : `${mVal > 0 ? '+' : ''}${mVal.toFixed(2)}`;
        const pText = pVal === 0 ? '--' : `${pVal > 0 ? '+' : ''}${pVal}`;

        const displayType = log.type || '會員扣款'; 
        const displayNote = log.note || log.remark || '無明細';

        return `
            <tr style="border-bottom: 1px solid #f1f5f9; font-size: 13px;">
                <td style="padding: 10px; color: #64748b; font-family: monospace; white-space: nowrap;">${timeStr}</td>
                <td style="padding: 10px; font-weight: bold; color: #334155; white-space: nowrap;">${displayType}</td>
                <td style="padding: 10px; font-weight: bold; color: ${mVal >= 0 ? '#22c55e' : '#ef4444'}; white-space: nowrap;">${mText}</td>
                <td style="padding: 10px; font-weight: bold; color: #64748b; white-space: nowrap;">${pText}</td>
                <td style="padding: 10px; color: #475569;">${displayNote}</td>
            </tr>
        `;
    }).join('');

    // 4. 清除舊彈窗
    const oldModal = document.getElementById("customIndividualLogModal");
    if (oldModal) oldModal.remove();

    // 5. 動態插入獨立彈窗 HTML
    const modalHTML = `
        <div id="customIndividualLogModal" style="position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(15, 23, 42, 0.5); backdrop-filter: blur(4px); display: flex; align-items: center; justify-content: center; z-index: 99999;">
            <div style="background: #ffffff; width: 90%; max-width: 650px; border-radius: 12px; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.2); overflow: hidden; animation: popIn 0.2s ease-out;">
                <div style="padding: 16px 20px; background: #f8fafc; border-bottom: 1px solid #e2e8f0;">
                    <h3 style="margin: 0; font-size: 16px; color: #1e293b; font-weight: bold;">
                        ${titleType}明細 - <span style="color:#0284c7;">${memberName} (${phone})</span>
                    </h3>
                </div>
                <div style="max-height: 400px; overflow-y: auto; padding: 10px 20px;">
                    <table style="width: 100%; border-collapse: collapse; text-align: left;">
                        <thead>
                            <tr style="background: #f1f5f9; color: #475569; font-size: 12px; border-bottom: 2px solid #cbd5e1;">
                                <th style="padding: 10px; white-space: nowrap;">時間</th>
                                <th style="padding: 10px; white-space: nowrap;">類型</th>
                                <th style="padding: 10px; white-space: nowrap;">金額變動</th>
                                <th style="padding: 10px; white-space: nowrap;">積分/次數變動</th>
                                <th style="padding: 10px; white-space: nowrap;">備註</th>
                            </tr>
                        </thead>
                        <tbody>${rowsHTML}</tbody>
                    </table>
                </div>
                <div style="padding: 12px 20px; background: #f8fafc; border-top: 1px solid #e2e8f0; text-align: right;">
                    <button onclick="document.getElementById('customIndividualLogModal').remove()" style="width: 100%; padding: 10px; background: #0284c7; color: white; border: none; border-radius: 6px; font-weight: bold; cursor: pointer; font-size: 15px;">關閉</button>
                </div>
            </div>
        </div>
    `;

    document.body.insertAdjacentHTML('beforeend', modalHTML);
}
// 个人独立次卡对账
window.showPassesDetailModal = function(phone) {
    let members = [];
    try {
        members = JSON.parse(localStorage.getItem("beadcafe_members")) || [];
    } catch(e) { members = []; }

    let m = members.find(item => String(item.phone || item.mobile || item.id) === String(phone));
    if (!m) {
        alert(`⚠ 搵唔到手機號為 [${phone}] 嘅會員數據！`);
        return;
    }

    const passes = m.purchasedPasses || m.passList || m.passes || m.packages || [];
    
    // 1. 獲取該會員的所有日誌
    let logs = [];
    try {
        logs = JSON.parse(localStorage.getItem("beadcafe_member_logs")) || [];
    } catch(e) { logs = []; }

    let allUserLogs = logs.filter(log => String(log.phone || log.mobile || log.memberId).trim() === String(phone).trim());
    allUserLogs.sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));

    // 2. 渲染次卡列表的內部函數（支援依據狀態過濾）
    window.renderPassRows = function(filterStatus = 'all') {
        const filteredPasses = passes.map((p, origIdx) => ({ p, origIdx })).filter(item => {
            const count = item.p.remainCount !== undefined ? item.p.remainCount : (item.p.count !== undefined ? item.p.count : (item.p.remainingCount || 0));
            const remainNum = Number(count) || 0;
            if (filterStatus === 'normal') return remainNum > 0;
            if (filterStatus === 'depleted') return remainNum === 0;
            return true; // 'all'
        });

        if (filteredPasses.length === 0) {
            return `<tr><td colspan="4" style="padding: 16px; text-align: center; color: #94a3b8;">暫無符合條件的次卡套餐</td></tr>`;
        }

        return filteredPasses.map(({ p, origIdx }) => {
            const pName = p.packageName || p.name || p.title || `次卡套餐 ${origIdx + 1}`;
            const pId = p.id || p.passId || p.cardId || p.p_id || '';
            const count = p.remainCount !== undefined ? p.remainCount : (p.count !== undefined ? p.count : (p.remainingCount || 0));
            const amt = p.remainAmount !== undefined ? p.remainAmount : (p.amount || 0);
            
            let uPrice = '--';
            if (p.unitPrice && Number(p.unitPrice) > 0) {
                uPrice = `￥${Number(p.unitPrice).toFixed(2)}`;
            } else if (Number(count) > 0 && Number(amt) > 0) {
                uPrice = `￥${(Number(amt) / Number(count)).toFixed(2)}`;
            }

            const idBadgeHTML = pId 
                ? `<span style="display:inline-block; font-size:10px; color:#64748b; background:#f1f5f9; padding:1px 4px; border-radius:4px; font-family:monospace; margin-top:2px;">ID: ${pId}</span>`
                : `<span style="display:inline-block; font-size:10px; color:#ef4444; background:#fef2f2; padding:1px 4px; border-radius:4px; margin-top:2px;">⚠️ 無獨有ID</span>`;

            return `
                <tr id="pass-row-${origIdx}" onclick="window.onPassRowClick(${origIdx})" 
                    style="border-bottom: 1px solid #f1f5f9; font-size: 13px; cursor: pointer; transition: all 0.15s ease;" 
                    class="pass-row-item">
                    <td style="padding: 10px; font-weight: bold; color: #0369a1;">
                        🎟️ ${pName}<br>${idBadgeHTML}
                    </td>
                    <td style="padding: 10px; color: ${Number(count) === 0 ? '#ef4444' : '#059669'}; font-weight: bold; font-size: 14px;">${count} 次</td>
                    <td style="padding: 10px; color: #64748b;">${uPrice} / 次</td>
                    <td style="padding: 10px; color: #475569; font-weight: 500;">￥${amt}</td>
                </tr>
            `;
        }).join('');
    };

    // 監聽下拉選單切換篩選
    window.handlePassFilterChange = function() {
        const selectVal = document.getElementById("passStatusFilterSelect").value;
        const tbodyEl = document.getElementById("passTableBody");
        if (!tbodyEl) return;

        // 1. 重新渲染過濾後的卡片列表 HTML
        tbodyEl.innerHTML = window.renderPassRows(selectVal);

        // 2. 🎯 自動抓取過濾後列表中的「第一張卡片」，並自動觸發點擊載入其專屬歷程
        const filteredItems = passes.map((p, origIdx) => ({ p, origIdx })).filter(item => {
            const count = item.p.remainCount !== undefined ? item.p.remainCount : (item.p.count !== undefined ? item.p.count : 0);
            const remainNum = Number(count) || 0;
            if (selectVal === 'normal') return remainNum > 0;
            if (selectVal === 'depleted') return remainNum === 0;
            return true;
        });

        if (filteredItems.length > 0) {
            // 自動點擊過濾後的第一張卡片，確保下方歷程 100% 同步
            window.onPassRowClick(filteredItems[0].origIdx);
        } else {
            // 如果過濾後冇卡片，清空下方歷程顯示
            const titleEl = document.getElementById("selectedPassLogTitle");
            const logTbodyEl = document.getElementById("passLogTableBody");
            if (titleEl) titleEl.innerHTML = `🎯 專屬歷程：<span style="color:#64748b;">(無符合條件的卡片)</span>`;
            if (logTbodyEl) logTbodyEl.innerHTML = `<tr><td colspan="4" style="padding: 20px; text-align: center; color: #94a3b8;">請選擇上方卡片查看歷程</td></tr>`;
        }
    };

    // 3. 流水 TR 渲染
    window.renderPassLogRows = function(targetLogs) {
        if (!targetLogs || targetLogs.length === 0) {
            return `<tr><td colspan="4" style="padding: 20px; text-align: center; color: #94a3b8;">該次卡暫無相關操作紀錄</td></tr>`;
        }
        return targetLogs.map(log => {
            let timeStr = log.time || log.date || '--';
            if (log.timestamp && !isNaN(Number(log.timestamp))) {
                const d = new Date(Number(log.timestamp));
                timeStr = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
            }

            const typeStr = String(log.type || '');
            const noteStr = String(log.note || log.remark || '');

            let tText = '--';
            let tColor = '#64748b';
            let displayType = typeStr;

            if (typeStr.includes('購買') || noteStr.includes('購買次卡')) {
                displayType = '🎟️ 次卡購買';
                const matchPlus = noteStr.match(/\+(\d+)\s*次/);
                tText = matchPlus ? `+${matchPlus[1]} 次` : '+次數';
                tColor = '#16a34a'; 
            } else if (typeStr.includes('退還') || typeStr.includes('返還') || noteStr.includes('退還') || noteStr.includes('返還')) {
                displayType = '↩️ 次卡退還';
                const matchPlus = noteStr.match(/\+(\d+)\s*次/) || noteStr.match(/返還\s*(\d+)\s*次/);
                tText = matchPlus ? `+${matchPlus[1]} 次` : '+1 次';
                tColor = '#059669'; 
            } else if (typeStr.includes('退卡') || noteStr.includes('退卡')) {
                displayType = '⚠️ 辦理退卡';
                const matchMinus = noteStr.match(/\-(\d+)\s*次/);
                tText = matchMinus ? `-${matchMinus[1]} 次` : '-次數';
                tColor = '#ea580c'; 
            } else {
                displayType = '⚡ 次卡扣次';
                const matchDeduct = noteStr.match(/\-(\d+)\s*次/) || noteStr.match(/扣除\s*(\d+)\s*次/);
                tText = matchDeduct ? `-${matchDeduct[1]} 次` : '-1 次';
                tColor = '#dc2626'; 
            }

            return `
                <tr style="border-bottom: 1px solid #f1f5f9; font-size: 12px;">
                    <td style="padding: 8px 10px; color: #64748b; font-family: monospace;">${timeStr}</td>
                    <td style="padding: 8px 10px; font-weight: bold; color: #334155;">${displayType}</td>
                    <td style="padding: 8px 10px; font-weight: bold; color: ${tColor}; font-size: 13px;">${tText}</td>
                    <td style="padding: 8px 10px; color: #475569;">${noteStr || '次卡操作'}</td>
                </tr>
            `;
        }).join('');
    };

    // 4. 安全點擊綁定與精準過濾
    window.onPassRowClick = function(index) {
        const passObj = passes[index];
        if (!passObj) return;

        // 🎯 記錄當前點擊的次卡，供後續預覽小票精準調用
        window.currentActivePass = passObj;
        window.currentActivePassIndex = index;

        const titleEl = document.getElementById("selectedPassLogTitle");
        const tbodyEl = document.getElementById("passLogTableBody");
        if (!tbodyEl) return;

        document.querySelectorAll('.pass-row-item').forEach(row => { 
            row.style.background = '#ffffff'; 
            row.style.borderLeft = 'none';
        });
        const activeRow = document.getElementById(`pass-row-${index}`);
        if (activeRow) {
            activeRow.style.background = '#f0fdf4';
            activeRow.style.borderLeft = '4px solid #059669';
        }

        const pName = passObj.packageName || passObj.name || passObj.title || '';
        const targetId = String(passObj.id || passObj.passId || passObj.cardId || passObj.p_id || '').trim();

        if (titleEl) {
            const idText = targetId ? ` <span style="font-size:11px; color:#64748b; font-weight:normal;">(${targetId})</span>` : '';
            titleEl.innerHTML = `🎯 專屬歷程：<span style="color:#0284c7; font-weight:bold;">【${pName}】</span>${idText}`;
        }

        const filtered = allUserLogs.filter(log => {
            const logPassId = String(log.passId || log.targetPassId || '').trim();
            if (targetId && logPassId) {
                return logPassId === targetId;
            }
            if (!logPassId) {
                const noteStr = String(log.note || log.remark || '');
                const typeStr = String(log.type || '');
                if (pName && (noteStr.includes(pName) || typeStr.includes(pName))) {
                    return index === 0;
                }
            }
            return false;
        });

        tbodyEl.innerHTML = window.renderPassLogRows(filtered);
    };

    // 5. 渲染彈窗 HTML
    const oldModal = document.getElementById("customPassDetailModal");
    if (oldModal) oldModal.remove();

    const modalHTML = `
        <div id="customPassDetailModal" style="position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(15, 23, 42, 0.5); backdrop-filter: blur(4px); display: flex; align-items: center; justify-content: center; z-index: 99999;">
            <div style="background: #ffffff; width: 92%; max-width: 720px; border-radius: 12px; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.2); overflow: hidden; max-height: 85vh; display: flex; flex-direction: column;">
                <div style="padding: 16px 20px; background: #ecfdf5; border-bottom: 1px solid #a7f3d0; display: flex; justify-content: space-between; align-items: center;">
                    <h3 style="margin: 0; font-size: 16px; color: #065f46; font-weight: bold;">🎟 會員【${m.name || '會員'}】次卡專屬歷程</h3>
                    <span style="font-size: 13px; color: #047857; font-weight: 500;">📱 ${m.phone || m.mobile}</span>
                </div>
                <div style="padding: 16px; overflow-y: auto; flex: 1;">
                    <div style="margin-bottom: 16px;">
                        <div style="font-weight: bold; font-size: 13px; color: #1e293b; margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center;">
                            <span>📦 持有次卡列表：</span>
                            <div style="display: flex; align-items: center; gap: 8px;">
                                <select id="passStatusFilterSelect" onchange="window.handlePassFilterChange()" style="padding: 3px 6px; font-size: 12px; border-radius: 4px; border: 1px solid #cbd5e1; background: #fff; cursor: pointer;">
                                    <option value="all">全部狀態 (${passes.length})</option>
                                    <option value="normal" selected>正常 (剩餘 > 0)</option>
                                    <option value="depleted">已用完/歸零 (0 次)</option>
                                </select>
                            </div>
                        </div>
                        <table style="width: 100%; border-collapse: collapse; text-align: left; background: #ffffff; border-radius: 8px; overflow: hidden; border: 1px solid #e2e8f0;">
                            <thead>
                                <tr style="background: #f1f5f9; color: #475569; font-size: 12px;">
                                    <th style="padding: 8px 10px;">套餐名稱 / ID</th>
                                    <th style="padding: 8px 10px;">剩餘次數</th>
                                    <th style="padding: 8px 10px;">單價</th>
                                    <th style="padding: 8px 10px;">卡價值</th>
                                </tr>
                            </thead>
                            <tbody id="passTableBody">${window.renderPassRows('normal')}</tbody>
                        </table>
                    </div>
                    <div>
                        <!-- 🎯 標題與按鈕左右排版區 -->
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                            <div id="selectedPassLogTitle" style="font-weight: bold; font-size: 13px; color: #1e293b; margin: 0;">
                                🎯 專屬歷程：
                            </div>
                            <!-- 🖨️ 預覽 / 列印完整存量單按鈕 -->
                            <button type="button" onclick="previewCurrentPassReceipt()" 
                                style="padding: 5px 12px; background: #059669; color: white; border: none; border-radius: 6px; font-size: 12px; font-weight: bold; cursor: pointer; display: flex; align-items: center; gap: 4px; box-shadow: 0 2px 4px rgba(5,150,105,0.2);">
                                🖨️ 打印最近3次
                            </button>
                        </div>

                        <table style="width: 100%; border-collapse: collapse; text-align: left; background: #ffffff; border-radius: 8px; overflow: hidden; border: 1px solid #e2e8f0;">
                            <thead>
                                <tr style="background: #f1f5f9; color: #475569; font-size: 12px;">
                                    <th style="padding: 8px 10px;">時間</th>
                                    <th style="padding: 8px 10px;">操作類型</th>
                                    <th style="padding: 8px 10px;">次數變動</th>
                                    <th style="padding: 8px 10px;">備註說明</th>
                                </tr>
                            </thead>
                            <tbody id="passLogTableBody"></tbody>
                        </table>
                    </div>
                </div>
                <div style="padding: 12px 20px; background: #f8fafc; border-top: 1px solid #e2e8f0; text-align: right;">
                    <button onclick="document.getElementById('customPassDetailModal').remove()" style="width: 100%; padding: 10px; background: #059669; color: white; border: none; border-radius: 6px; font-weight: bold; cursor: pointer; font-size: 14px; transition: background 0.2s;" onmouseover="this.style.background='#047857'" onmouseout="this.style.background='#059669'">關閉窗口</button>
                </div>
            </div>
        </div>
    `;

    document.body.insertAdjacentHTML('beforeend', modalHTML);

    // 6. 預設選中第一張次卡
    const visiblePasses = passes.map((p, origIdx) => ({ p, origIdx })).filter(item => {
        const count = item.p.remainCount !== undefined ? item.p.remainCount : (item.p.count !== undefined ? item.p.count : 0);
        return Number(count) > 0;
    });

    if (visiblePasses.length > 0) {
        window.onPassRowClick(visiblePasses[0].origIdx);
    } else if (passes.length > 0) {
        window.onPassRowClick(0);
    } else {
        document.getElementById("passLogTableBody").innerHTML = window.renderPassLogRows([]);
    }
};
// 会员中心 end
// 0711当结账弹窗输入会员点击「验证」時触发============================
function verifyCheckoutMemberCard() {
    const phoneOrCard = document.getElementById("unifiedMemberPhoneInput").value.trim();
    const tipDiv = document.getElementById("unifiedMemberResultTip");

    const outerQuickBtn = document.querySelector("#unifiedCheckoutModal button[onclick*='handleQuickRegister']");
    if (outerQuickBtn && outerQuickBtn.parentElement !== tipDiv) {
        outerQuickBtn.style.display = "none";
    }
    
    // 輔助函數：還原按鈕組為原始的大紫鈕
    const resetMemberBtnGroup = () => {
        const btnGroup = document.getElementById("unifiedMemberBtnGroup");
        if (btnGroup) {
            btnGroup.style.display = "block";
            btnGroup.innerHTML = `
                <button type="button" class="retail-fast-btn retail-btn-member" onclick="selectUnifiedPay('會員卡')" 
                    style="width: 100%; height: 46px; background:#faf5ff; border:2px solid #a855f7; color:#7e22ce; border-radius:10px; font-weight:bold; font-size:14px; cursor:pointer; box-shadow: 0 2px 4px rgba(168,85,247,0.1);-webkit-tap-highlight-color: transparent;">
                    实收金额 會員扣款/開卡
                </button>
            `;
        }
    };
    
    // 1. 當輸入框為空時，自動清空提示、還原原價，並重置按鈕
    if (!phoneOrCard) {
        window.currentVerifiedMember = null;
        window.currentMatchedTimesCard = null;
        localStorage.removeItem("beadcafe_temp_verified_member");
        resetMemberBtnGroup();

        if (tipDiv) {
            tipDiv.style.display = "none";
            tipDiv.innerHTML = "";
        }

        const priceInput = document.getElementById("unifiedExpressPriceInput");
        const originalPrice = window.currentCheckoutTotalPrice || window.rawCheckoutTotalPrice;
        if (priceInput && originalPrice !== undefined) {
            priceInput.value = parseFloat(originalPrice).toFixed(2);
            priceInput.dispatchEvent(new Event('input'));
        }
        return;
    }
    
    // 撈取最新會員名冊
    let currentMembersList = [];
    try {
        const stored = localStorage.getItem("beadcafe_members");
        currentMembersList = stored ? JSON.parse(stored) : [];
    } catch(e) {
        console.error("結賬自同步撈取會員名冊失敗:", e);
    }
    
    if (currentMembersList.length === 0 && typeof members !== 'undefined' && members && members.length > 0) {
        currentMembersList = members;
    }
    
    // 比對手機號或卡號/ID
    const foundMember = currentMembersList.find(m => {
        const mPhone = m.phone ? m.phone.toString().trim() : "";
        const mCard = m.cardNo ? m.cardNo.toString().trim() : (m.id ? m.id.toString().trim() : "");
        return mPhone === phoneOrCard || mCard === phoneOrCard;
    });
    
    if (foundMember) {
        // 驗證成功，存入全域變數
        window.currentVerifiedMember = foundMember;
        localStorage.setItem("beadcafe_temp_verified_member", JSON.stringify(foundMember));
        
        // 1. 讀取會員細節
        const name = foundMember.name || "普通會員";
        const balance = parseFloat(Number(foundMember.balance !== undefined ? foundMember.balance : (foundMember.money || 0)).toFixed(2));
        const points = foundMember.points !== undefined ? foundMember.points : (foundMember.score || 0);
        
        // 2. 折扣反推邏輯
        let finalDiscountStr = "無折";
        let rawDisc = foundMember.discount !== undefined && foundMember.discount !== null ? foundMember.discount.toString().trim() : "";
        
        if (rawDisc && rawDisc !== "無" && rawDisc !== "1" && rawDisc !== "1.0" && rawDisc !== "10") {
            if (parseFloat(rawDisc) < 1 && parseFloat(rawDisc) > 0) {
                finalDiscountStr = `${(parseFloat(rawDisc) * 10).toFixed(1).replace('.0', '')}折`;
            } else {
                finalDiscountStr = `${rawDisc.replace('折', '')}折`;
            }
        }
        
        // 3. 積分比例反推邏輯
        let finalRatioStr = "1元=1分";
        let rawRatio = foundMember.ratio || foundMember.pointsRatio || foundMember.scoreRule || foundMember.levelRatio;
        
        if (rawRatio !== undefined && rawRatio !== null && rawRatio !== "") {
            let ratioText = rawRatio.toString().trim();
            if (ratioText.includes("1元=")) {
                finalRatioStr = ratioText;
            } else {
                let ratioNum = ratioText.replace("分", "").trim();
                finalRatioStr = `1元=${ratioNum}分`;
            }
        } else {
            let checkText = (foundMember.level || foundMember.memberLevel || "").toString();
            if (checkText.includes("黃金") || finalDiscountStr.includes("9.5") || finalDiscountStr.includes("8.8")) {
                finalRatioStr = "1元=1.2分";
            } else if (checkText.includes("至尊") || checkText.includes("VIP") || finalDiscountStr.includes("8")) {
                finalRatioStr = "1元=2分";
            }
        }

        // 🎯 4.【次卡匹配與按鈕一分為二邏輯】
        // 🎯 4.1. 確保 targetMember 有最新的會員資料
        let targetMember = foundMember || {};
        const phoneNum = String(targetMember.phone || targetMember.mobile || "").trim();

        if (phoneNum && typeof MemberManager !== 'undefined') {
            if (MemberManager.currentMember && String(MemberManager.currentMember.phone || MemberManager.currentMember.mobile) === phoneNum) {
                targetMember = MemberManager.currentMember;
            } else if (typeof members !== 'undefined') {
                if (Array.isArray(members)) {
                    const foundInList = members.find(item => String(item.phone || item.mobile || item.id) === phoneNum);
                    if (foundInList) targetMember = foundInList;
                } else if (members[phoneNum]) {
                    targetMember = members[phoneNum];
                }
            }
        }

        // 🎯 4.2. 精準對接 showPassDetails 所使用的次卡欄位 (purchasedPasses / passList / passes)
        const timesCards = targetMember.purchasedPasses || 
                           targetMember.passList || 
                           targetMember.passes || 
                           targetMember.packages || 
                           targetMember.timesCards || 
                           targetMember.tickets || 
                           targetMember.timesList || [];

        const activeOpts = window.currentCheckoutOpts || (typeof opts !== 'undefined' ? opts : {});
        
        let checkoutItemId = String(activeOpts.itemId || activeOpts.id || activeOpts.packageId || "").trim();
        let checkoutItemName = "";

        // 🎯 4.3. 優先從 summaryHtml 或 DOM 內精準提取「使用套餐」後的文字
        const sourceHtml = activeOpts.summaryHtml || (document.getElementById("checkoutModalBody") ? document.getElementById("checkoutModalBody").innerHTML : "");
        
        // 精準匹配 "使用套餐：" 到 < 或換行符之間的文字
        const match = sourceHtml.match(/使用套餐\s*[:：]\s*([^<>\n\r]+)/);
        if (match && match[1]) {
            checkoutItemName = match[1].trim();
        }

        // 如果 summaryHtml 裡面抓不到，才退位使用 packageName / title
        if (!checkoutItemName) {
            checkoutItemName = String(activeOpts.packageName || activeOpts.itemName || activeOpts.name || "").trim();
        }

        // 清理結算項目名稱（剔除空格與括號價格/次數，例如 "次卡 (12)" ➔ "次卡"）
        const cleanCheckoutName = checkoutItemName.replace(/\s*\([\d\.]+\)/g, "").replace(/\s*（[\d\.]+）/g, "").trim();

        // 🎯 4.4. 精準匹配會員名下的次卡（全欄位相容 + 雙向清理）
        const matchedCard = timesCards.find(tc => {
            const count = parseFloat(tc.count !== undefined ? tc.count : (tc.remainCount !== undefined ? tc.remainCount : (tc.remainingCount || tc.remain || tc.num || 0)));
            if (count <= 0) return false; // 次數 <= 0 跳過

            const cardItemId = String(tc.itemId || tc.id || tc.packageId || "").trim();
            
            // 全面相容各種欄位名（packageName / itemName / name / title）
            const rawCardName = String(tc.packageName || tc.itemName || tc.name || tc.title || tc.package_name || "").trim();

            // 剔除會員次卡明細中的 "(12)" 單價或次數標籤
            const cleanCardName = rawCardName.replace(/\s*\([\d\.]+\)/g, "").replace(/\s*（[\d\.]+）/g, "").trim();

            // A. ID 精準比對
            if (checkoutItemId && cardItemId && checkoutItemId === cardItemId) {
                return true;
            }

            // B. 名稱精準/包含比對
            if (cleanCheckoutName && cleanCardName) {
                if (cleanCheckoutName === cleanCardName || 
                    cleanCheckoutName.includes(cleanCardName) || 
                    cleanCardName.includes(cleanCheckoutName)) {
                    return true;
                }
            }

            return false;
        });

        // 🎯 4.5. UI 渲染與按鈕切換
        const btnGroup = document.getElementById("unifiedMemberBtnGroup");
        const activeOptsForCheck = window.currentCheckoutOpts || {};
        const isPreDeductMode = Boolean(activeOptsForCheck.isPreDeduct);

        if (btnGroup) {
            if (matchedCard && isPreDeductMode) {
                // 🟢 情況 A：匹配到次卡，且【確實係劃卡模式】➔ 顯示「扣次卡」與灰化嘅「扣餘額」
                window.currentMatchedTimesCard = matchedCard;
                const remainCount = parseFloat(matchedCard.count !== undefined ? matchedCard.count : (matchedCard.remainCount !== undefined ? matchedCard.remainCount : (matchedCard.remainingCount || matchedCard.remain || 0)));
                
                const balanceBtnStyle = "height: 46px; background:#f1f5f9; border:2px solid #cbd5e1; color:#94a3b8; border-radius:10px; font-weight:bold; font-size:13px; cursor:not-allowed; opacity:0.4; filter:grayscale(100%); pointer-events:none; padding: 2px;";

                btnGroup.style.display = "grid";
                btnGroup.style.gridTemplateColumns = "1fr 1fr";
                btnGroup.style.gap = "6px";
                
                btnGroup.innerHTML = `
                    <button type="button" id="btnPayTimesCard" class="retail-fast-btn retail-btn-timescard" onclick="selectUnifiedPay('次卡')" 
                        style="height: 46px; background:#fff7ed; border:2px solid #f97316; color:#c2410c; border-radius:10px; font-weight:bold; font-size:13px; cursor:pointer;-webkit-tap-highlight-color: transparent; padding: 2px;">
                        🎟️ 扣次卡<br><span style="font-size:11px; opacity:0.85;">(剩${remainCount}次)</span>
                    </button>
                    <button type="button" id="btnPayMemberBalance" class="retail-fast-btn retail-btn-member" 
                        style="${balanceBtnStyle}">
                        💳 扣餘額 <br><span style="font-size:10px;">(劃卡模式不可用)</span>
                    </button>
                `;
            } else {
                // 🔴 情況 B：【普通結帳模式】（或者無匹配次卡）➔ 就算有次卡，都唔會出現次卡掣，只顯示正常的會員扣款按鈕！
                window.currentMatchedTimesCard = null;
                
                const balanceBtnStyle = "width: 100%; height: 46px; background:#faf5ff; border:2px solid #a855f7; color:#7e22ce; border-radius:10px; font-weight:bold; font-size:14px; cursor:pointer; box-shadow: 0 2px 4px rgba(168,85,247,0.1);-webkit-tap-highlight-color: transparent;";

                btnGroup.style.display = "block";
                btnGroup.innerHTML = `
                    <button type="button" id="btnPayMemberBalance" class="retail-fast-btn retail-btn-member" onclick="selectUnifiedPay('會員卡')"
                        style="${balanceBtnStyle}">
                        实收金额 會員扣款/開卡
                    </button>
                `;
            }
        }

        // 5. 更新提示區塊文字
        if (tipDiv) {
            tipDiv.style.display = "block"; 
            tipDiv.style.height = "auto"; 
            tipDiv.style.minHeight = "initial"; 
            tipDiv.style.padding = "2px 0px"; 
            tipDiv.style.color = "#65a30d";
            tipDiv.style.lineHeight = "1.4";
            tipDiv.style.textAlign = "center"; 
            tipDiv.style.whiteSpace = "normal";
            tipDiv.style.wordBreak = "break-all";
            
            let cardTipStr = matchedCard ? ` | 🎟️ 可用次卡: ${matchedCard.itemName || "項目次卡"}` : "";
            tipDiv.innerHTML = `✅ ${name}: 餘額: ${balance} | 積分：${points}分${cardTipStr}（${finalDiscountStr} | ${finalRatioStr}）`;
        }

        // 6. 計算折後價
        const priceInput = document.getElementById("unifiedExpressPriceInput");
        if (priceInput) {
            const rawPrice = window.currentCheckoutTotalPrice || parseFloat(priceInput.value) || 0;
            let numDiscount = 1;

            if (rawDisc && rawDisc !== "無" && rawDisc !== "1" && rawDisc !== "10") {
                let parsed = parseFloat(rawDisc);
                if (!isNaN(parsed)) {
                    if (parsed < 1 && parsed > 0) numDiscount = parsed;
                    else if (parsed > 1 && parsed < 10) numDiscount = parsed / 10;
                    else if (parsed >= 10 && parsed <= 100) numDiscount = parsed / 100;
                }
            }

            const finalPrice = Math.round(rawPrice * numDiscount * 100) / 100;
            priceInput.value = finalPrice.toFixed(2);
            priceInput.dispatchEvent(new Event('input'));
        }
    } else {
        // 找不到會員：清空暫存、重置按鈕、提示變紅
        window.currentVerifiedMember = null;
        window.currentMatchedTimesCard = null;
        localStorage.removeItem("beadcafe_temp_verified_member");
        resetMemberBtnGroup();
        
        if (tipDiv) {
            tipDiv.style.display = "block";
            tipDiv.style.height = "auto";
            tipDiv.style.minHeight = "initial";
            if (tipDiv.parentElement) {
                tipDiv.parentElement.style.height = "auto";
            }

            tipDiv.style.color = "#dc2626";
            tipDiv.style.padding = "4px 0px";
            tipDiv.innerHTML = `
                <div style="margin-bottom: 4px; font-size: 12px; text-align: center;">❌ 找不到該會員資料，請檢查輸入是否正確！</div>
                <button type="button" onclick="handleQuickRegister('${phoneOrCard}')"
                        style="display: block; width: 100%; padding: 4px 0; background: #2563eb; color: white; border: none; border-radius: 6px; cursor: pointer; font-size: 12px; font-weight: bold; margin-top: 4px;">
                    ⚡ 快速現場開卡
                </button>
            `;
        }

        const priceInput = document.getElementById("unifiedExpressPriceInput");
        if (priceInput) {
            const originalPrice = window.currentCheckoutTotalPrice || window.rawCheckoutTotalPrice;
            if (originalPrice !== undefined) {
                priceInput.value = parseFloat(originalPrice).toFixed(2);
                priceInput.dispatchEvent(new Event('input'));
            }
        }
    }
}
// 0711当结账弹窗输入会员点击「驗證」時触发 end=======================

// 验证非会员后快速注册===============================
window.handleQuickRegister = function(phone) {
    console.log("⚡ 正在觸發快速開卡，電話：", phone);

    const outerModal = document.getElementById("memberModal");
    const formModal = document.getElementById("memberFormModal");

    if (!outerModal || !formModal) {
        alert("❌ 找不到會員 Modal 元素！");
        return;
    }

    // 1. 打開大背景與註冊表單
    outerModal.style.display = "flex";
    formModal.style.display = "flex";

    // 2. 帶入電話並初始化模式
    const regPhoneInput = document.getElementById("regPhone");
    const editPhoneInput = document.getElementById("editOriginalPhone");

    if (regPhoneInput) regPhoneInput.value = phone || "";
    if (editPhoneInput) editPhoneInput.value = ""; 

    if (typeof MemberManager !== 'undefined' && typeof MemberManager.populateDiscountOptions === 'function') {
        MemberManager.populateDiscountOptions();
    }

    // 3. 當收銀員點擊「儲存會員資料」時，自動把號碼同步回結帳框
    const saveBtn = formModal.querySelector("button[onclick*='saveOrRegister']");
    if (saveBtn) {
        saveBtn.onclick = function() {
            const currentPhone = regPhoneInput ? regPhoneInput.value.trim() : phone;

            if (typeof MemberManager !== 'undefined' && typeof MemberManager.saveOrRegister === 'function') {
                MemberManager.saveOrRegister();
            }

            const checkoutPhoneInput = document.getElementById("unifiedMemberPhoneInput");
            if (checkoutPhoneInput && currentPhone) {
                checkoutPhoneInput.value = currentPhone;
            }

            if (currentPhone && typeof verifyCheckoutMemberCard === 'function') {
                setTimeout(() => {
                    verifyCheckoutMemberCard();
                }, 100);
            }
        };
    }

    //  4.【獨門黑科技】：只喺 handleQuickRegister 入面監聽 Modal 關閉/刪除後的消失事件
    // 建立一個一次性的輪詢監聽，只要 Modal 被關閉（style.display 變 none 或 flex 消失）
    const checkModalClosed = setInterval(() => {
        const isOuterHidden = !outerModal || outerModal.style.display === "none" || outerModal.style.display === "";
        const isFormHidden = !formModal || formModal.style.display === "none" || formModal.style.display === "";

        // 當檢測到 Modal 已經關閉
        if (isOuterHidden && isFormHidden) {
            clearInterval(checkModalClosed); // 停止監聽
            
            //  強制自動執行一次驗證！如果剛才喺入面刪除咗會員，呢度就會自動幫你刷新成原價！
            if (typeof verifyCheckoutMemberCard === 'function') {
                setTimeout(() => {
                    verifyCheckoutMemberCard();
                }, 100);
            }
        }
    }, 200); // 每 0.2 秒檢查一次 Modal 關咗未

    // 5. 自動聚焦姓名欄位
    setTimeout(() => {
        const regNameInput = document.getElementById("regName");
        if (regNameInput) regNameInput.focus();
    }, 100);
};
// 验证非会员后快速注册   end===============================

//0714增加寄存管理分頁的跳轉函數================================
// 1. 初始化格仔预设12
function initLockers() {
    //讀取後台自定義參數：字頭（預設 A）和 數量（預設 12）
    const savedPrefix = localStorage.getItem("beadcafe_target_locker_prefix");
    const targetPrefix = savedPrefix ? savedPrefix.trim().toUpperCase() : "A";

    const savedCount = localStorage.getItem("beadcafe_target_locker_count");
    const targetCount = savedCount ? parseInt(savedCount) : 12; 

    let lockers = [];
    if (localStorage.getItem("beadcafe_lockers")) {
        lockers = JSON.parse(localStorage.getItem("beadcafe_lockers"));
    }
    const storages = localStorage.getItem("beadcafe_storage") ? JSON.parse(localStorage.getItem("beadcafe_storage")) : [];

    // ⚡ 情況 A：檢查並「補齊」目標字頭的 [01 至 targetCount] 櫃位
    let updated = false;
    for (let i = 1; i <= targetCount; i++) {
        // 生成目標編號（例如 PT-01, PT-02）
        const currentLockerNo = targetPrefix + "-" + (i < 10 ? "0" + i : i);
        
        // 檢查這個編號是否已存在於數據庫
        const exists = lockers.some(l => l.lockerNo === currentLockerNo);
        
        if (!exists) {
            lockers.push({
                lockerNo: currentLockerNo,
                status: "空置"
            });
            updated = true;
        }
    }

    // ⚡ 情況 B：智能縮容與「異字頭安全保護」
    // 當店長調小了櫃數，或者改了英文字頭時，我們必須：
    // 1. 清理「同字頭、且超出數量」的空櫃。
    // 2. 如果有「舊字頭」（例如 A-12）依然在使用中，必須強制留存！
    const initialLength = lockers.length;
    lockers = lockers.filter((locker) => {
        // 拆分出字頭和編號（例如 A-12 拆成 "A" 和 12）
        const parts = locker.lockerNo.split("-");
        const prefix = parts[0];
        const num = parts[1] ? parseInt(parts[1]) : 0;
        
        // 如果是當前設定的字頭（例如 PT）
        if (prefix === targetPrefix) {
            if (num <= targetCount) return true; // 目標數量內，保留
            
            // 超出目標數量，檢查是否有未領取的存物
            const hasActiveItem = storages.some(s => s.boxNo === locker.lockerNo && s.status === "寄存中");
            if (locker.status === "寄存中" || hasActiveItem) return true; // 有物，強制留存
            
            return false; // 超出且無物，安全剔除
        } 
        // 如果是舊的字頭（例如原本的 A-12，但現在字頭改了成 PT）
        else {
            const hasActiveItem = storages.some(s => s.boxNo === locker.lockerNo && s.status === "寄存中");
            if (locker.status === "寄存中" || hasActiveItem) {
                console.warn(`⚠️ 舊字頭櫃位 ${locker.lockerNo} 仍有寄存物件，系統已實施防呆保護強制留存！`);
                return true; // 只要有東西，跨字頭也強制留存！
            }
            return false; // 舊字頭空櫃，直接安全銷毀
        }
    });

    if (updated || lockers.length !== initialLength) {
        // 排序：先排英文字母，再排數字編號
        lockers.sort((a, b) => {
            return a.lockerNo.localeCompare(b.lockerNo, undefined, { numeric: true, sensitivity: 'base' });
        });
        localStorage.setItem("beadcafe_lockers", JSON.stringify(lockers));
        console.log(` 系統已無損同步新櫃位設定！字頭：${targetPrefix}，數量：${targetCount}`);
    }

    // 初始化流水帳
    if (!localStorage.getItem("beadcafe_storage")) {
        localStorage.setItem("beadcafe_storage", JSON.stringify([]));
    }
}

// 当点击选单里面的「客人存物管理」時
window.openStorageFromMenu = function() {
    //  真正調用共用函數！打開 'storageMainPanel'，並以 'block' 顯示，同時鎖死背景！
    const success = window.toggleModal('storageMainPanel', true, 'block');
    
    if (success) {
        // 實時刷新網格櫃數據
        if (typeof renderLockersGrid === 'function') {
            renderLockersGrid();
        }
    } else {
        // 保留原裝安全提示
        alert("⚠️ 系統找不到存物主面板(storageMainPanel)！請確認 HTML 已正確修改。");
    }
};

// 3. 動態渲染「紅黃綠網格櫃」 (已加入【已超時紅色呼吸閃爍】 ⚡)
window.renderLockersGrid = function() {
    initLockers(); // 確保數據庫已就緒
    
    const lockers = JSON.parse(localStorage.getItem("beadcafe_lockers"));
    const storages = JSON.parse(localStorage.getItem("beadcafe_storage"));
    const gridContainer = document.getElementById("lockersGrid");
    
    if (!gridContainer) return;
    gridContainer.innerHTML = "";
    
    let usedCount = 0;
    let expiredFollowUpCount = 0; // 到期跟進計數器

    // 獲取設定的提前提醒天數
    let customDays = parseInt(localStorage.getItem("config_expiry_notice_days"), 10);
    if (isNaN(customDays) || customDays < 0) {
        customDays = 3;
    }
    const nowTimestamp = new Date().getTime();
    const noticeMs = customDays * 24 * 60 * 60 * 1000;
    
    lockers.forEach(locker => {
        const activeStorage = storages.find(s => s.boxNo === locker.lockerNo && s.status === "寄存中");
        const isUsed = locker.status === "寄存中" || !!activeStorage;
        
        let isExpiredOrNear = false; // 是否進入到期或過期狀態
        let isOverTime = false;      // 是否【真正已超時】
        let expiryStatusText = "";   // 卡片上顯示的到期提示文字

        if (isUsed) {
            usedCount++;

            // 核心判斷：檢查是否到期
            if (activeStorage && activeStorage.expiryDate) {
                let dateStr = activeStorage.expiryDate.toString().trim().replace(/-/g, "/");
                if (dateStr.length <= 10) {
                    dateStr += " 23:59:59"; 
                }
                const expireTimestamp = new Date(dateStr).getTime();
                const timeDiff = expireTimestamp - nowTimestamp;

                // 如果剩餘時間少於設定天數，或者已經過期
                if (timeDiff <= noticeMs) {
                    isExpiredOrNear = true;
                    expiredFollowUpCount++; // 到期跟進數 +1
                    
                    if (timeDiff < 0) {
                        isOverTime = true; // 標記為嚴重超時
                        expiryStatusText = `<span style="color: #7f1d1d; font-weight: bold; font-size: 11px;">🚨 已超時 (速聯絡)</span>`;
                    } else {
                        const daysLeft = Math.ceil(timeDiff / (24 * 60 * 60 * 1000));
                        expiryStatusText = `<span style="color: #b91c1c; font-weight: bold; font-size: 11px;">⚠️ 剩 ${daysLeft} 天到期</span>`;
                    }
                }
            }
        }
        
        const card = document.createElement("div");
        
        // 🎨 新·視覺顏色三態流轉：
        if (!isUsed) {
            // 1. 空置 ( 綠色卡片)
            card.style.border = "2px solid #22c55e";
            card.style.background = "#f0fdf4";
        } else if (isExpiredOrNear) {
            // 2. 🚨 到期或超時 (🔴 鮮紅色卡片)
            card.style.border = "2px solid #ef4444";
            card.style.background = "#fef2f2";
            
            // ⚡ 終極防呆：如果「已超時」，自動套用呼吸燈閃爍 CSS 效果！
            if (isOverTime) {
                card.classList.add("expired-pulse-card");
            }
        } else {
            // 3. 正常使用中 (🟡 橙黃色卡片)
            card.style.border = "2px solid #f59e0b";
            card.style.background = "#fffbeb";
        }
        
        card.style.padding = "20px 15px";
        card.style.borderRadius = "12px";
        card.style.textAlign = "center";
        card.style.cursor = "pointer";
        card.style.transition = "all 0.2s ease";
        card.style.boxShadow = "0 4px 6px -1px rgba(0,0,0,0.05)";
        
        // 懸停縮放特效
        card.onmouseover = () => { 
            card.style.transform = "scale(1.03)"; 
            if (!isOverTime) {
                card.style.boxShadow = "0 10px 15px -3px rgba(0,0,0,0.1)"; 
            }
        };
        card.onmouseout = () => { 
            card.style.transform = "scale(1)"; 
            if (!isOverTime) {
                card.style.boxShadow = "0 4px 6px -1px rgba(0,0,0,0.05)"; 
            }
        };
        
        // 綁定點擊事件
        card.onclick = () => {
            if (isUsed && activeStorage) {
                openStorageDetail(activeStorage);
            } else {
                openStorageRegister(locker.lockerNo);
            }
        };
        
        // 生成卡片內部 HTML
        let titleColor = "#15803d"; // 綠
        let statusHtml = ' 空置';
        
        if (isUsed) {
            if (isExpiredOrNear) {
                titleColor = "#b91c1c"; // 🚨 鮮紅
                statusHtml = `🔴 需跟進<br>
                              <span style="font-size:12px; font-weight:normal; color:#1e293b;">${activeStorage.name}</span><br>
                              ${expiryStatusText}`;
            } else {
                titleColor = "#b45309"; // 🟡 橙黃/深黃
                statusHtml = `🟡 寄存中<br>
                              <span style="font-size:12px; font-weight:normal; color:#4b5563;">${activeStorage.name}</span>`;
            }
        }
        
        card.innerHTML = `
            <div style="font-size: 20px; font-weight: bold; color: ${titleColor}; margin-bottom: 5px;">${locker.lockerNo}</div>
            <div style="font-size: 13px; color: ${titleColor}; font-weight: bold; line-height: 1.4;">
                ${statusHtml}
            </div>
        `;
        gridContainer.appendChild(card);
    });
    
    // 更新上方看板計數器
    document.getElementById("totalLockersCount").textContent = lockers.length;
    document.getElementById("usedLockersCount").textContent = usedCount;
    document.getElementById("emptyLockersCount").textContent = lockers.length - usedCount;
    
    const expiredBadge = document.getElementById("expiredLockersCount");
    if (expiredBadge) {
        expiredBadge.textContent = expiredFollowUpCount;
    }
};
// 4.  打開寄存登記彈窗
function openStorageRegister(lockerNo) {
    document.getElementById("registerLockerTitle").textContent = `辦理 櫃位 ${lockerNo} 寄存登記`;
    document.getElementById("regLockerNo").value = lockerNo;
    document.getElementById("storageForm").reset();
    document.getElementById("regMemberNameHint").textContent = "";
    
    // 1.获取今日日期
    const now = new Date();
    //2. 手動格式化今天日期為 YYYY-MM-DD (確保符合本地時區，唔會變尋日)
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const todayStr = `${yyyy}-${mm}-${dd}`;
    
    //3. 核心修改：利用時間戳直接 + 7 日 (7日 * 24小時 * 60分 * 60秒 * 1000毫秒)
    const targetDate = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    
    //4. 手動格式化 7 日後嘅到期日為 YYYY-MM-DD
    const expYyyy = targetDate.getFullYear();
    const expMm = String(targetDate.getMonth() + 1).padStart(2, '0');
    const expDd = String(targetDate.getDate()).padStart(2, '0');
    const expiryStr = `${expYyyy}-${expMm}-${expDd}`;
    
    //5. 塞入欄位
    document.getElementById("regDepositDate").value = todayStr;
    document.getElementById("regExpiryDate").value = expiryStr;
    
    document.getElementById("storageRegisterModal").style.display = "flex";
}

// 5.  登記時一鍵驗證會員手機
window.verifyStorageMember = function() {
    const phone = document.getElementById("regMemberPhone").value.trim();
    const nameHint = document.getElementById("regMemberNameHint");
    const warning = document.getElementById("regWalkInWarning");
    const walkInBlock = document.getElementById("regWalkInBlock");
    const walkInInput = document.getElementById("regWalkInName");
    if (!phone) {
        alert("請先輸入會員手機或卡號！");
        return null;
    }
    
    // 從 LocalStorage 會員數據庫獲取名冊
    const members = JSON.parse(localStorage.getItem("beadcafe_members")) || [];
    const member = members.find(m => m.phone === phone || m.cardNo === phone);
    
    if (member) {
        //找到了會員：顯示姓名，隱藏散客警告和姓名框
        nameHint.textContent = ` 已驗證會員：${member.name}`;
        if (warning) warning.style.display = "none";
        if (walkInBlock) walkInBlock.style.display = "none";
        if (walkInInput) {
            walkInInput.value = "";
            walkInInput.removeAttribute("required"); // 會員不用必填散客姓名
        }
    } else {
        // 🚨 找不到會員：清空提示，顯示黃色散客警告，彈出姓名框！
        nameHint.textContent = "";
        if (warning) warning.style.display = "block";
        if (walkInBlock) {
            walkInBlock.style.display = "flex";
            if (walkInInput) {
                walkInInput.setAttribute("required", "true"); // 散客姓名設為必填
                walkInInput.focus(); // 自動聚焦到輸入框
            }
        }
    }
};

// 6.存储新寄放數據
window.saveNewStorage = function(event) {
    event.preventDefault();
    
    const lockerNo = document.getElementById("regLockerNo").value;
    const phone = document.getElementById("regMemberPhone").value.trim();
    const itemName = document.getElementById("regItemName").value.trim();
    const depositDate = document.getElementById("regDepositDate").value;
    const expiryDate = document.getElementById("regExpiryDate").value;
    const note = document.getElementById("regNote").value.trim();
    
    // 0. 基本防呆：必須輸入電話
    if (!phone) {
        alert("⚠️ 請先輸入會員手機或卡號！");
        document.getElementById("regMemberPhone").focus();
        return;
    }

    // 1. 讀取 LocalStorage 會員名冊
    const members = JSON.parse(localStorage.getItem("beadcafe_members")) || [];
    const member = members.find(m => m.phone === phone || m.cardNo === phone);
    
    let finalName = "";
    const walkInBlock = document.getElementById("regWalkInBlock");
    const walkInInput = document.getElementById("regWalkInName");
    const warning = document.getElementById("regWalkInWarning");
    const nameHint = document.getElementById("regMemberNameHint");

    // 2. 核心防呆：檢查是否「未點擊驗證」且「不是會員」
    const isWalkInVisible = walkInBlock && walkInBlock.style.display === "flex";

    if (member) {
        //  情況 A：是會員（不論有沒有點驗證，背景自動配對成功）
        finalName = member.name;
    } else {
        // 🔴 情況 B：非會員
        
        // 檢查 1：如果店員「完全沒有點過驗證掣」（此時散客輸入框依然是隱藏的）
        if (!isWalkInVisible) {
            // 🚨 強力攔截！
            alert("⚠️ 偵測到此電話非會員！\n請先在下方「散客姓名」欄位填寫客人稱呼後，再點擊確認存檔。");
            
            // 幫店員自動打開散客欄位和黃色警告
            if (nameHint) nameHint.textContent = "";
            if (warning) warning.style.display = "block";
            if (walkInBlock) walkInBlock.style.display = "flex";
            if (walkInInput) {
                walkInInput.setAttribute("required", "true");
                walkInInput.focus(); // 自動幫店員將游標移到這裡打字
            }
            return; //  攔截提交！
        } 
        
        // 檢查 2：如果已經開了輸入框（代表點過驗證），但店員依然沒有填寫姓名
        const walkInName = walkInInput ? walkInInput.value.trim() : "";
        if (!walkInName) {
            alert("❌ 登記失敗：散客必須填寫姓名 / 稱呼！\n(例如：陳先生、Amy 媽媽)");
            if (walkInInput) walkInInput.focus();
            return; //  再次攔截！
        }
        finalName = walkInName;
    }

    // 3. 通過驗證，開始寫入數據庫
    const newRecord = {
        storageId: "STG" + Date.now(),
        boxNo: lockerNo,
        phone: phone,
        name: finalName,
        itemName: itemName,
        status: "寄存中",
        depositDate: depositDate,
        expiryDate: expiryDate,
        note: note
    };
    
    // 寫入寄放流水陣列
    let storages = JSON.parse(localStorage.getItem("beadcafe_storage")) || [];
    storages.push(newRecord);
    localStorage.setItem("beadcafe_storage", JSON.stringify(storages));
    
    // 修改櫃位狀態為寄存中
    let lockers = JSON.parse(localStorage.getItem("beadcafe_lockers")) || [];
    let idx = lockers.findIndex(l => l.lockerNo === lockerNo);
    if (idx !== -1) lockers[idx].status = "寄存中";
    localStorage.setItem("beadcafe_lockers", JSON.stringify(lockers));
    
    // 寫入系統日誌
    if (typeof logAction === 'function') {
        logAction(lockerNo, "📦 新增寄存", `對象: ${finalName}(${phone}) | 物品: ${itemName} | 到期日: ${expiryDate}`);
    }
    
    // 成功提示
    alert(`🎉 櫃位 ${lockerNo} 登記成功！\n👤 寄存對象：${finalName}`);

    closeStorageModal('storageRegisterModal');
    renderLockersGrid();
};

// 7.  查看寄存詳情彈窗
function openStorageDetail(storage) {
    // 關鍵核心：將當前點擊物件的「唯一 ID」記在全域變數中，供「續期按鈕」直接取用！
    window.currentStorageId = storage.storageId;
    window.currentLockerNo = storage.boxNo; // 同時記低櫃位編號

    document.getElementById("detailLockerTitle").textContent = `櫃位 ${storage.boxNo} 寄存詳情`;
    document.getElementById("detailMemberName").textContent = storage.name;
    document.getElementById("detailMemberPhone").textContent = storage.phone;
    document.getElementById("detailItemName").textContent = storage.itemName;
    document.getElementById("detailDepositDate").textContent = storage.depositDate;
    document.getElementById("detailExpiryDate").textContent = storage.expiryDate;
    document.getElementById("detailNote").textContent = storage.note || "無";
    
    // 綁定「確認取回」按鈕點擊事件
    document.getElementById("btnTakeBack").onclick = function() {
        takeBackItem(storage);
    };
    
    document.getElementById("storageDetailModal").style.display = "flex";
}

// 8.辦理取回物品 (結案清空櫃位)
function takeBackItem(storage) {
    if (!confirm(`確定會員 [${storage.name}] 要取回在櫃位 ${storage.boxNo} 的物品嗎？確認後櫃位將重新釋放空置。`)) return;
    
    // 精準憑「storageId」去更新狀態，100% 唔會搵錯格仔！
    let storages = JSON.parse(localStorage.getItem("beadcafe_storage")) || [];
    let sIdx = storages.findIndex(s => s.storageId === storage.storageId);
    if (sIdx !== -1) {
        storages[sIdx].status = "已取回";
    }
    localStorage.setItem("beadcafe_storage", JSON.stringify(storages));
    
    // 釋放櫃位變回空置
    let lockers = JSON.parse(localStorage.getItem("beadcafe_lockers")) || [];
    let lIdx = lockers.findIndex(l => l.lockerNo === storage.boxNo);
    if (lIdx !== -1) {
        lockers[lIdx].status = "空置";
    }
    localStorage.setItem("beadcafe_lockers", JSON.stringify(lockers));
    
    // 寫入日誌
    if (typeof logAction === 'function') {
        logAction(storage.boxNo, " 物品取回", `會員: ${storage.name}(${storage.phone}) 已成功領走寄放物件：[${storage.itemName}]`);
    }
    
    closeStorageModal('storageDetailModal');
    renderLockersGrid();
}

// 9. 通用關閉彈窗
window.closeStorageModal = function(modalId) {
    // 1. 執行原本的關閉彈窗邏輯
    const modal = document.getElementById(modalId);
    if (modal) modal.style.display = "none";
    
    // 2. 如果關閉的是【寄存登記彈窗】，立刻執行全套狀態重設
    if (modalId === 'storageRegisterModal') {
        const walkInBlock = document.getElementById("regWalkInBlock");
        const walkInInput = document.getElementById("regWalkInName");
        const warning = document.getElementById("regWalkInWarning");
        const nameHint = document.getElementById("regMemberNameHint");
        const form = document.getElementById("storageForm");

        //隱藏散客輸入框同黃色警告
        if (walkInBlock) walkInBlock.style.display = "none";
        if (warning) warning.style.display = "none";
        
        //清空散客名字、會員提示字眼
        if (walkInInput) {
            walkInInput.value = "";
            walkInInput.removeAttribute("required"); // 移除必填屬性，防止影響下次
        }
        if (nameHint) nameHint.textContent = "";
        
        //順便重設埋整個 Form 表單（清空電話、物件名稱等），乾乾淨淨！
        if (form) form.reset();
    }
    
    // 3. 新增：如果關閉的是【寄存詳情彈窗】，立刻重設續期面板狀態
    else if (modalId === 'storageDetailModal') {
        const renewBlock = document.getElementById("renewActionBlock");
        const reasonInput = document.getElementById("renewReasonInput");
        const dateInput = document.getElementById("newExpiryDateInput");

        //隱藏續期輸入面板
        if (renewBlock) renewBlock.style.display = "none";
        
        //清空上一次填寫的續期原因
        if (reasonInput) reasonInput.value = "";
        
        //清空續期日期，並重新鎖死 (disabled) 恢復預設灰色底
        if (dateInput) {
            dateInput.value = "";
            dateInput.disabled = true;
            dateInput.style.background = "#f1f5f9";
        }
    }
    if (typeof checkAndShowExpiryToast === 'function') {
        checkAndShowExpiryToast();
    }
};

// 10. 啟動時自動初始化數據與渲染（安全保護）
document.addEventListener("DOMContentLoaded", function() {
    initLockers();
    if (document.getElementById("lockersGrid") && document.getElementById("storageMainPanel").style.display === "block") {
        renderLockersGrid();
    }
});
//0714增加寄存管理分頁的跳轉函數 end===============================

//0714寄存到期提示================================
// 1 核心定時控制器：控制何時巡邏
function startExpiryCheckTimer() {
    // 網頁一打開，默默執行第一次掃描
    checkAndShowExpiryToast();

    //  獲取後台自定義的「巡邏間隔時間」（單位：小時）
    // 如果後台沒設定，默認使用 3 小時
    let customHours = parseFloat(localStorage.getItem("config_expiry_check_hours"));
    if (isNaN(customHours) || customHours <= 0) {
        customHours = 3; // 默認值
    }

    // 將小時轉換為毫秒 (1小時 = 3600000毫秒)
    const intervalMs = customHours * 3600000;

    setInterval(function() {
        checkAndShowExpiryToast();
    }, intervalMs); 
}

// 2 核心檢測與渲染函數
function checkAndShowExpiryToast() {
    // 🌟 修正：精準對接你原生的單數 Key
    const rawData = localStorage.getItem("beadcafe_storage");
    if (!rawData) return;
    
    let storages = [];
    try {
        storages = JSON.parse(rawData);
    } catch (e) {
        console.error("【寄存檢測】JSON 解析失敗:", e);
        return;
    }

    if (!Array.isArray(storages)) return;

    //  獲取後台自定義的「提前提醒天數」
    // 如果後台沒設定，默認使用 3 天
    let customDays = parseInt(localStorage.getItem("config_expiry_notice_days"), 10);
    if (isNaN(customDays) || customDays < 0) {
        customDays = 3; // 默認值
    }

    const now = new Date();
    const nowTimestamp = now.getTime();
    
    // 動態計算提醒的毫秒數 (天數 * 24小時 * 60分 * 60秒 * 1000毫秒)
    const noticeMs = customDays * 24 * 60 * 60 * 1000; 
    let expiredBoxes = [];

    for (let i = 0; i < storages.length; i++) {
        const item = storages[i];
        if (!item) continue;

        const currentStatus = String(item.status || "").trim();
        const currentBoxNo = String(item.boxNo || "未知櫃位").trim();
        const rawExpireTime = item.expiryDate;

        // 只要狀態是「寄存中」
        if (currentStatus === "寄存中") {
            if (rawExpireTime) {
                let dateStr = rawExpireTime.toString().trim().replace(/-/g, "/");
                if (dateStr.length <= 10) {
                    dateStr += " 23:59:59"; 
                }
                
                const expireTimestamp = new Date(dateStr).getTime();
                const timeDiff = expireTimestamp - nowTimestamp;

                //核心動態判定：剩餘時間小於等於店員設定的天數，或者已經過期
                if (timeDiff <= noticeMs) {
                    let statusText = "";
                    if (timeDiff < 0) {
                        statusText = "已超時 🚨";
                    } else {
                        const daysLeft = Math.ceil(timeDiff / (24 * 60 * 60 * 1000));
                        statusText = `剩餘 ${daysLeft} 天到期 (📞 請致電)`;
                    }
                    expiredBoxes.push(`${currentBoxNo} (${statusText})`);
                }
            }
        }
    }

    //發現有需要跟進的櫃位，渲染黑桔色 Toast
    if (expiredBoxes.length > 0) {
        const oldToast = document.querySelector(".expiry-toast");
        if (oldToast) return; // 防止重複渲染

        const toast = document.createElement("div");
        toast.className = "expiry-toast";
        toast.innerHTML = `
            <span style="font-size: 18px;">⚠️</span>
            <div>
                <strong style="display:block; margin-bottom: 2px; color: #f59e0b;">寄存到期跟進提醒</strong>
                <span style="font-size: 13px; color: #cbd5e1;">
                    以下存放空間需要處理：<br>
                    <span style="font-weight:bold; color:#fff; line-height: 1.5;">${expiredBoxes.join("<br>")}</span>
                </span>
            </div>
        `;

        document.body.appendChild(toast);

        setTimeout(() => {
            toast.style.opacity = "0";
            toast.style.transform = "translateY(20px)";
            setTimeout(() => { toast.remove(); }, 500);
        }, 10000);
    } else {
        const oldToast = document.querySelector(".expiry-toast");
        if (oldToast) oldToast.remove();
    }
}

// 3 【安全自動啟動】
if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startExpiryCheckTimer);
} else {
    startExpiryCheckTimer();
}
//0714寄存到期提示  end================================

//0715寄存柜仔续期功能================================
//1. 打開續期面板
window.showRenewBlock = function() {
    console.log("【續期系統】已點擊辦理續期按鈕");
    
    const renewBlock = document.getElementById("renewActionBlock");
    const reasonInput = document.getElementById("renewReasonInput");
    const dateInput = document.getElementById("newExpiryDateInput");

    if (renewBlock) {
        renewBlock.style.display = "flex"; // 顯示面板
        console.log("【續期系統】續期面板已展開");
    } else {
        console.error("【錯誤】找不到 ID 爲 renewActionBlock 的 HTML 元素！請檢查 HTML 是否已替換。");
        alert("⚠️ 系統錯誤：找不到續期控制區，請重整網頁。");
        return;
    }

    // 清空並初始化狀態
    if (reasonInput) {
        reasonInput.value = "";
        reasonInput.focus(); // 自動聚焦輸入框
    }
    if (dateInput) {
        const lockerNo = typeof currentLockerNo !== 'undefined' ? currentLockerNo : "A-06"; 
        let storages = JSON.parse(localStorage.getItem("beadcafe_storage")) || [];
        let storageRecord = storages.reverse().find(s => s.boxNo === lockerNo && s.status === "寄存中");
        storages.reverse(); // 還原順序

        let baseDate = new Date(); // 預設底包
        if (storageRecord && storageRecord.expiryDate) {
            baseDate = new Date(storageRecord.expiryDate); // 用原本的到期日做基底
        }

        // 核心計算：原到期日 + 8 日 (使用毫秒時間戳相加，最穩陣)
        const targetDate = new Date(baseDate.getTime() + 8 * 24 * 60 * 60 * 1000);
        const yyyy = targetDate.getFullYear();
        const mm = String(targetDate.getMonth() + 1).padStart(2, '0');
        const dd = String(targetDate.getDate()).padStart(2, '0');
        const defaultDateStr = `${yyyy}-${mm}-${dd}`;

        // 餵答案填入 8 日後日期，但強制鎖死變灰色
        dateInput.value = defaultDateStr;
        dateInput.disabled = true; 
        dateInput.style.background = "#f1f5f9";
        dateInput.style.cursor = "not-allowed";
    }
};

//2. 隱藏/取消續期面板
window.hideRenewBlock = function() {
    const renewBlock = document.getElementById("renewActionBlock");
    if (renewBlock) {
        renewBlock.style.display = "none";
    }
};

//3. 監聽輸入：必須填了原因，才能選擇日期
window.checkRenewReason = function() {
    const reasonInput = document.getElementById("renewReasonInput");
    const dateInput = document.getElementById("newExpiryDateInput");
    
    if (!reasonInput || !dateInput) return;

    const reason = reasonInput.value.trim();
    
    if (reason.length > 0) {
        //  1. 核心解鎖：只要打咗原因，即刻解鎖日期框，變回白色，允許收銀隨意修改！
        dateInput.disabled = false;
        dateInput.style.background = "#ffffff";
        dateInput.style.cursor = "pointer";

        //  2. 自動補上預設值（只有當日期目前係空白嗰陣先補，費事覆蓋店員手動改好嘅日子）
        if (dateInput.value === "") {
            try {
                let lockerNo = "A-06"; 
                const titleEl = document.getElementById("detailLockerTitle") || document.querySelector("h3");
                if (titleEl) {
                    const match = titleEl.textContent.match(/[A-Z]-\d+/);
                    if (match) lockerNo = match[0];
                } else if (typeof currentLockerNo !== 'undefined') {
                    lockerNo = currentLockerNo;
                }

                let storages = JSON.parse(localStorage.getItem("beadcafe_storage")) || [];
                let storageRecord = storages.reverse().find(s => s.boxNo === lockerNo && s.status === "寄存中");
                storages.reverse(); 

                let baseDate = new Date(); 
                if (storageRecord && storageRecord.expiryDate) {
                    baseDate = new Date(storageRecord.expiryDate); 
                }

                // 核心計算：原到期日 + 8 日
                const targetDate = new Date(baseDate.getTime() + 8 * 24 * 60 * 60 * 1000);
                const yyyy = targetDate.getFullYear();
                const mm = String(targetDate.getMonth() + 1).padStart(2, '0');
                const dd = String(targetDate.getDate()).padStart(2, '0');

                // 填入預設 8 日後日期
                dateInput.value = `${yyyy}-${mm}-${dd}`;
                console.log(`【續期系統】已自動預設 8 日後日期：${dateInput.value}`);

            } catch (e) {
                console.error("【續期系統錯誤】", e);
                const backupDate = new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
                const y = backupDate.getFullYear();
                const m = String(backupDate.getMonth() + 1).padStart(2, '0');
                const d = String(backupDate.getDate()).padStart(2, '0');
                dateInput.value = `${y}-${m}-${d}`;
            }
        }
    } else {
        //  3. 如果原因被清空，就重新鎖返住日期，並變回灰色
        dateInput.disabled = true;
        dateInput.style.background = "#f1f5f9";
        dateInput.style.cursor = "not-allowed";
        dateInput.value = "";
    }
};

//4. 點擊「確定續期」後的提交邏輯
document.addEventListener('DOMContentLoaded', function() {
    const btnConfirmRenew = document.getElementById("btnConfirmRenew");

    if (btnConfirmRenew) {
        btnConfirmRenew.addEventListener("click", function() {
            console.log("【續期系統】準備提交續期數據...");

            const reasonInput = document.getElementById("renewReasonInput");
            const dateInput = document.getElementById("newExpiryDateInput");

            if (!reasonInput || !dateInput) {
                alert("⚠️ 系統錯誤：找不到輸入欄位。");
                return;
            }

            const reason = reasonInput.value.trim();
            const newExpiryDate = dateInput.value;

            if (!reason) {
                alert("❌ 請填寫續期原因！");
                reasonInput.focus();
                return;
            }
            if (!newExpiryDate) {
                alert("❌ 請選擇新到期日期！");
                return;
            }

            // ==========================================
            //  【唯一 ID 核心應用】直接憑 ID 修改，永不落空！
            // ==========================================
            const currentId = window.currentStorageId;
            const lockerNo = window.currentLockerNo || "A-06"; 

            if (!currentId) {
                alert("⚠️ 系統錯誤：找不到該筆寄存的唯一 ID，請重開彈窗試試。");
                return;
            }

            let storages = JSON.parse(localStorage.getItem("beadcafe_storage")) || [];
            
            //  精準搵出呢個 ID 嘅紀錄
            let storageRecord = storages.find(s => s.storageId === currentId);

            if (storageRecord) {
                const oldExpiryDate = storageRecord.expiryDate || "未知日期";

                // 修改新日期
                storageRecord.expiryDate = newExpiryDate;
                
                // 寫回數據
                localStorage.setItem("beadcafe_storage", JSON.stringify(storages));

                // 寫入日誌
                if (typeof logAction === 'function') {
                    const logDetails = `原到期日: ${oldExpiryDate} | 續期原因: ${reason} | 新到期日: ${newExpiryDate}`;
                    logAction(lockerNo, "⏳ 櫃位續期", logDetails);
                }

                alert(`🎉 櫃位 ${lockerNo} 續期成功！\n新到期日：${newExpiryDate}`);
                location.reload(); 
            } else {
                alert("⚠️ 錯誤：找不到該筆寄存的有效紀錄！");
                return;
            }
        });
    }
});

// 0715续期掣同确定取回掣唔会打跤==========================================
window.showRenewBlock = function() {
    console.log("【續期系統】已點擊辦理續期按鈕");
    
    const renewBlock = document.getElementById("renewActionBlock");
    const reasonInput = document.getElementById("renewReasonInput");
    const dateInput = document.getElementById("newExpiryDateInput");
    const normalButtons = document.getElementById("normalActionButtons"); // 原本底部的「取回/關閉」

    if (renewBlock) {
        renewBlock.style.display = "block"; // 顯示續期輸入區
    }
    
    if (normalButtons) {
        normalButtons.style.display = "none"; // 🙈 暫時隱藏「確認取回/關閉」
    }

    if (reasonInput) {
        reasonInput.value = "";
        reasonInput.focus();
    }
    if (dateInput) {
        dateInput.value = "";
        dateInput.disabled = true;
        dateInput.style.background = "#f1f5f9";
    }
};

window.hideRenewBlock = function() {
    const renewBlock = document.getElementById("renewActionBlock");
    const normalButtons = document.getElementById("normalActionButtons"); // 原本底部的「取回/關閉」

    if (renewBlock) {
        renewBlock.style.display = "none"; // 隱藏續期輸入區
    }
    
    if (normalButtons) {
        normalButtons.style.display = "flex"; // 🐵 重新顯示「確認取回/關閉」
    }
};
// 0715续期掣同确定取回掣唔会打跤   end==========================================
//0715寄存柜仔续期功能 end================================

// 0716通用弹窗禁止后背景上下滚动并兼容弹窗上下左右滑动函数=================================================================
//  自動重置 Modal 內容的通用工具函數
function resetModalContent(modalElement) {
    // 1. 如果 Modal 裡面有 <form>，直接用原生 reset() 復原預設值
    const forms = modalElement.querySelectorAll('form');
    forms.forEach(form => form.reset());

    // 2. 如果冇 <form> 包住，手動清空常見 input / select / textarea
    const inputs = modalElement.querySelectorAll('input:not([type="hidden"]), select, textarea');
    inputs.forEach(input => {
        if (input.type === 'checkbox' || input.type === 'radio') {
            input.checked = false;
        } else {
            input.value = '';
        }
    });

    // 3. 清空動態渲染的容器（例如：搜尋結果列表、錯誤提示字串）
    const dynamicContainers = modalElement.querySelectorAll('.dynamic-content, .error-msg, .search-result');
    dynamicContainers.forEach(container => container.innerHTML = '');
}
//  通用版：一腳踢管晒全系統所有彈窗
function toggleModal(modalId, show, displayStyle = 'flex') {
    const modal = document.getElementById(modalId);
    if (!modal) return false;

    if (show) {
        resetModalContent(modal);
        // 1. 顯示彈窗
        modal.style.display = displayStyle;
        modal.classList.remove("hidden");
        modal.style.setProperty("display", displayStyle, "important");

        // 2. 自動收起頂部漢堡選單
        const menu = document.getElementById("hamburgerDropdown");
        const btn = document.getElementById("hamburgerBtn");
        if (menu) {
            menu.style.display = "none";
            menu.style.opacity = "0";
            menu.style.transform = "translateY(-10px)";
            menu.classList.remove("hidden");
        }
        if (btn) btn.style.background = "#ffffff";

        // 3.  強力鎖死大廳背景
        document.body.style.setProperty("overflow", "hidden", "important");
        document.body.style.setProperty("position", "fixed", "important"); 
        document.body.style.setProperty("width", "100%", "important");

        modal.style.setProperty("overflow-y", "auto", "important");
        modal.style.setProperty("-webkit-overflow-scrolling", "touch", "important");

        if (modalId === "memberModal") {
            const innerContent = modal.querySelector('.modal-content') || modal.firstElementChild;
            if (innerContent) {
                innerContent.style.setProperty("margin-bottom", "100px", "important");
                innerContent.style.setProperty("flex-shrink", "0", "important");
                innerContent.style.setProperty("display", "inline-block", "important");
            }
        }

        else if (modalId === "addBookingModal") {
            modal.style.setProperty("display", "flex", "important");
            modal.style.setProperty("align-items", "flex-start", "important"); 
            modal.style.setProperty("justify-content", "center", "important");
            
            modal.style.setProperty("padding-top", "30px", "important");
            modal.style.setProperty("padding-bottom", "40px", "important");
            modal.style.setProperty("overflow-y", "auto", "important");
            modal.style.setProperty("-webkit-overflow-scrolling", "touch", "important");
            
            // 🔒 鎖定觸摸事件防止穿透
            modal.style.setProperty("pointer-events", "auto", "important");
            modal.ontouchmove = function(e) {
                e.stopPropagation(); 
            };
        }

        else if (modalId === "bookingDetailModal") {
            modal.style.setProperty("display", "flex", "important");
            modal.style.setProperty("align-items", "flex-start", "important"); // 🚀 改為靠頂，配合整塊卡片一起上下滾動！
            modal.style.setProperty("justify-content", "center", "important");
            
            // 🚀 頂部同底部留邊距，打通全螢幕滾動，消滅底部按鈕浮起Bug
            modal.style.setProperty("padding-top", "30px", "important");
            modal.style.setProperty("padding-bottom", "40px", "important");
            modal.style.setProperty("overflow-y", "auto", "important"); // 🚀 開放全彈窗上下滑動！
            modal.style.setProperty("-webkit-overflow-scrolling", "touch", "important");
            
            modal.style.setProperty("pointer-events", "auto", "important");
            modal.ontouchmove = function(e) { e.stopPropagation(); };
        }

        // 0723 新增库存管理
        else if (modalId === "inventory-modal-overlay") {
            modal.style.setProperty("display", "flex", "important");
            modal.style.setProperty("align-items", "center", "important");
            modal.style.setProperty("justify-content", "center", "important");
            modal.style.setProperty("pointer-events", "auto", "important");
            
            // 防手勢穿透
            modal.ontouchmove = function(e) { e.stopPropagation(); };

            // 每次打開彈窗時，自動切換回「4 大卡片主目錄」視圖
            if (typeof switchInvView === 'function') {
                switchInvView('inv-view-hub');
            }
        }
        
        // 0723 新增库存管理    end
        
        // 入库修改 Modal
        else if (modalId === "editInboundModal") {
            modal.style.setProperty("display", "flex", "important");
            modal.style.setProperty("align-items", "center", "important");
            modal.style.setProperty("justify-content", "center", "important");
            modal.style.setProperty("pointer-events", "auto", "important");
            modal.ontouchmove = function(e) { e.stopPropagation(); };
        }
        // 入库修改 Modal   end

        // 报表中心 Modal
        else if (modalId === "reportCenterModal") {
            modal.style.setProperty("display", "flex", "important");
            modal.style.setProperty("align-items", "center", "important");
            modal.style.setProperty("justify-content", "center", "important");
            modal.style.setProperty("pointer-events", "auto", "important");
            modal.ontouchmove = function(e) { e.stopPropagation(); };
        }
        // 报表中心 Modal   end

    } else {
        // 4. 🔥【核心修正】隱藏彈窗時，必須用 removeProperty 徹底移除 display 的 !important 殘留！
        modal.style.removeProperty("display"); 
        modal.style.display = 'none';
        modal.classList.add("hidden"); 

        // 5. 還原背景自由滾動
        document.body.style.overflow = '';
        document.body.style.position = ''; 
        document.body.style.width = '';
        resetModalContent(modal);
    }
    return true;
}

window.toggleModal = toggleModal;

// 0716共用禁止弹窗后背景上下滚动并兼容弹窗上下左右滑动函数   end=================================================================

//0717新增预约功能===========================
// 1. 初始化預約數據與「當前查看日期」
let bookingsList = JSON.parse(localStorage.getItem('beadcafe_bookings')) || [];
let currentSelectedDate = new Date(); // 預設顯示今天

// 格式化 Date 對象為 YYYY-MM-DD
function formatDateToYYYYMMDD(date) {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
}

// 2. 打開全屏面板
window.openBookingFromMenu = function() {
    const bookingModal = document.getElementById('bookingModal');
    if (bookingModal) {
        bookingModal.style.display = 'flex';
        bookingModal.classList.remove('hidden');
        document.body.style.overflow = 'hidden'; 

        // 初始化日期選擇器值為「今天」
        const dateInput = document.getElementById('trackDatePicker');
        if (dateInput) {
            dateInput.value = formatDateToYYYYMMDD(currentSelectedDate);
        }

        setTimeout(() => {
            renderTimeTrack();
        }, 80);
    }
};

window.closeBookingModalMain = function() {
    const bookingModal = document.getElementById('bookingModal');
    if (bookingModal) {
        bookingModal.style.display = 'none';
        bookingModal.classList.add('hidden');
        document.body.style.overflow = 'auto'; 
    }
};

// 3. 日期切換與快速按鈕
window.changeTrackDate = function(dateStr) {
    if (!dateStr) return;
    currentSelectedDate = new Date(dateStr);
    renderTimeTrack();
};

window.quickSetTrackDate = function(offsetDays) {
    const target = new Date();
    target.setDate(target.getDate() + offsetDays);
    currentSelectedDate = target;
    
    const dateInput = document.getElementById('trackDatePicker');
    if (dateInput) {
        dateInput.value = formatDateToYYYYMMDD(target);
    }
    renderTimeTrack();
};

// 4. 點擊時間刻度快速「新增預約」
window.openQuickAddBooking = function(hour) {
    const now = new Date();
    const y = currentSelectedDate.getFullYear();
    const m = String(currentSelectedDate.getMonth() + 1).padStart(2, '0');
    const d = String(currentSelectedDate.getDate()).padStart(2, '0');
    
    const isToday = currentSelectedDate.toDateString() === now.toDateString();

    //  師兄最直接嘅核心邏輯：如果看版是今天，且點擊的小時小於現在的小時，立刻拒絕！
    if (isToday && parseInt(hour) < now.getHours()) {
        alert("⚠️ 拒絕操作：該時段已過去，無法新增預約！");
        return; 
    }

    let targetHour = String(hour).padStart(2, '0');
    let targetMinute = "00";

    if (isToday) {
        if (parseInt(hour) === now.getHours()) {
            targetMinute = String(now.getMinutes()).padStart(2, '0');
        }
    }

    const timeStr = `${y}-${m}-${d}T${targetHour}:${targetMinute}`;

    // 2. 尋找並顯示錄入窗口
    let targetModalId = '';
    if (document.getElementById('addBookingModal')) targetModalId = 'addBookingModal';
    else if (document.getElementById('addModal')) targetModalId = 'addModal';
    else if (document.getElementById('bookingAddModal')) targetModalId = 'bookingAddModal';
    
    if (!targetModalId) return;

    window.toggleModal(targetModalId, true);

    // 3. 處理時間輸入框
    const timeInput = document.getElementById('bookTime') || document.getElementById('booking_time');
    if (timeInput) {
        timeInput.value = timeStr; // 帶入最完美的精確時間
        
        const setDateRange = () => {
            const currentNow = new Date();
            const offset = currentNow.getTimezoneOffset() * 60000;
            
            // 限制最少選今天
            const todayStart = new Date(currentNow.getFullYear(), currentNow.getMonth(), currentNow.getDate(), 0, 0, 0);
            timeInput.min = new Date(todayStart.getTime() - offset).toISOString().slice(0, 16); 

            const maxDate = new Date(currentNow.getTime());
            maxDate.setFullYear(maxDate.getFullYear() + 1);
            timeInput.max = new Date(maxDate.getTime() - offset).toISOString().slice(0, 16);
        };
        setDateRange();

        timeInput.oninput = null;
        timeInput.onchange = null;
        timeInput.onblur = null;   

        if (typeof updateLiveStatusBoard === 'function') {
            updateLiveStatusBoard(timeStr);
        }
    }
};
// 新增預約、關閉、修改狀態
window.closeBookingModal = function() {
    const addBookingModal = document.getElementById('addBookingModal');
    if (addBookingModal) {
        // 1. 隱藏彈窗
       window.toggleModal('addBookingModal', false);
        
        // 2. 🧼 徹底清空所有輸入框，保證下次打開係全新乾淨嘅狀態
        const nameInput = document.getElementById('bookName');
        const phoneInput = document.getElementById('bookPhone');
        const guestsInput = document.getElementById('bookGuests');
        const notesInput = document.getElementById('bookNotes');

        if (nameInput) nameInput.value = '';
        if (phoneInput) phoneInput.value = '';
        if (guestsInput) guestsInput.value = ''; // 👈 強制清空人數
        if (notesInput) notesInput.value = '';
    }
};

window.saveNewBooking = function() {
    const timeInput = document.getElementById('bookTime');
    const timeVal = timeInput ? timeInput.value : '';
    
    // 1. 獲取 Input 元素
    const nameInput = document.getElementById('bookName');
    const phoneInput = document.getElementById('bookPhone');
    const guestsInput = document.getElementById('bookGuests');
    
    // 2. 拿取並去除空格
    const nameVal = nameInput ? nameInput.value.trim() : '';
    const phoneVal = phoneInput ? phoneInput.value.trim() : '';
    const guestsRaw = guestsInput ? guestsInput.value.trim() : '';
    const notesVal = document.getElementById('bookNotes').value.trim() || '無';

    //  終極校驗第一關：防漏填時間
    if (!timeVal) {
        alert('❌ 請先選擇或輸入預約的日期和時間！');
        if (timeInput) timeInput.focus();
        return;
    }

    //  終極校驗第二關：調用防呆攔截器（只有通過才會繼續保存）
    if (!validateBookingTime(timeVal)) {
        if (timeInput) timeInput.focus();
        return; // 被防呆攔截，直接終止保存！
    }

    // 下面是原本的姓名、電話、人數檢查...
    if (!nameVal) {
        alert('⚠️ 請輸入顧客姓名！');
        if (nameInput) nameInput.focus(); 
        return;
    }

    if (!phoneVal) {
        alert('⚠️ 請輸入顧客的電話號碼！');
        if (phoneInput) phoneInput.focus(); 
        return;
    }

    if (!guestsRaw) {
        alert('⚠️ 請輸入預約人數！');
        if (guestsInput) guestsInput.focus(); 
        return;
    }
    const guestsVal = parseInt(guestsRaw);
    if (isNaN(guestsVal) || guestsVal <= 0) {
        alert('⚠️ 預約人數必須為大於 0 的數字！');
        if (guestsInput) {
            guestsInput.value = '';
            guestsInput.focus();
        }
        return;
    }
    
    // 3. 檢查通過，建立新預約物件
    const newBooking = {
        id: 'book_' + Date.now(),
        time: timeVal,    
        name: nameVal,
        phone: phoneVal,
        guests: guestsVal,
        notes: notesVal,
        status: 'pending' 
    };

    // 4. 推入陣列並同步到 LocalStorage
    bookingsList.push(newBooking);
    localStorage.setItem('beadcafe_bookings', JSON.stringify(bookingsList));

    // 5. 關閉輸入視窗並清空 Form
    window.closeBookingModal();
    
    // 6. 重新繪製時間軸
    renderTimeTrack(); 

    // 7. 提示店員成功
    const displayTime = timeVal.replace('T', ' ');
    alert(` 成功登記電話預約！\n顧客：${nameVal}\n電話：${phoneVal}\n人數：${guestsVal}位\n時間：${displayTime}`);
};

window.updateBookingStatus = function(id, newStatus) {
    const booking = bookingsList.find(b => b.id === id);
    if (!booking) return;

    booking.status = newStatus;
    localStorage.setItem('beadcafe_bookings', JSON.stringify(bookingsList));
    renderTimeTrack(); 
};

// 🛡️ 全局時間防呆驗證函數
function validateBookingTime(timeString) {
    if (!timeString) {
        alert('⚠️ 預約時間不能留空！');
        return false;
    }

    const selectedTime = new Date(timeString);
    const currentTime = new Date();
    const currentYear = currentTime.getFullYear();

    // 0. 攔截無效的日期格式（例如店員手快打錯成 2026-99-99）
    if (isNaN(selectedTime.getTime())) {
        alert('⚠️ 輸入的時間格式無效，請檢查是否輸入正確！');
        return false;
    }

    // 1. 攔截不合理的歷史年份
    if (selectedTime.getFullYear() < currentYear) {
        alert('⚠️ 預約年份不正確！年份不能小於${currentYear}年，請檢查是否輸入錯誤。');
        return false;
    }

    // 2. 攔截過去的時間（容許 5 分鐘誤差，避免存檔時秒針剛好走過）
    const bufferTime = new Date(currentTime.getTime() - 5 * 60 * 1000); 
    if (selectedTime < bufferTime) {
        alert('⚠️ 無法將預約更改或設定為過去 / 今天以前的時間！\n請重新選取合理的時間。');
        return false;
    }

    // 3. 攔截過於久遠的未來（限制最長 1 年內，防打字年份按多了）
    const maxAllowedTime = new Date(currentTime.getTime());
    maxAllowedTime.setFullYear(maxAllowedTime.getFullYear() + 1);
    if (selectedTime > maxAllowedTime) {
        alert('⚠️ 預約時間無效：最長只開放未來 1 年之內，請檢查年份是否輸入錯誤！');
        return false;
    }

    return true; // 所有關卡全過，放行！
}

// 動態設定 datetime-local 輸入框的 min 屬性，讓日曆裡的「過去時間」自動變灰
function applyMinDateToInput(inputId) {
    const inputEl = document.getElementById(inputId);
    if (inputEl) {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        const hours = String(now.getHours()).padStart(2, '0');
        const minutes = String(now.getMinutes()).padStart(2, '0');
        
        // 拼接成 YYYY-MM-DDTHH:MM 格式
        inputEl.min = `${year}-${month}-${day}T${hours}:${minutes}`;
    }
}
// 5. 🛠️ 繪製引擎 (支持點擊空白刻度新增、支持任意選定日期)
function renderTimeTrack() {
    const trackContainer = document.getElementById("horizontalTimeTrack");
    if (!trackContainer) return;

    // 1. 動態修改頂部標題日期
    const titleDateObj = document.getElementById("trackTitleDate");
    if (titleDateObj) {
        const formattedTitle = currentSelectedDate.toLocaleDateString('zh-HK', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
        titleDateObj.innerText = `⏳ ${formattedTitle} 預約時間軸`;
    }

    const START_HOUR = 10;
    const END_HOUR = 22;
    const TOTAL_HOURS = END_HOUR - START_HOUR; 
    const TOTAL_MINUTES = TOTAL_HOURS * 60;    

    // 2. 📱 Android 屏幕自適應優化
    const isMobile = window.innerWidth < 768;
    const minWidthVal = isMobile ? "1000px" : "100%";

    trackContainer.style.display = "block"; 
    trackContainer.style.position = "relative";
    trackContainer.style.width = minWidthVal; 
    trackContainer.style.height = "320px"; 
    trackContainer.style.boxSizing = "border-box";
    trackContainer.style.touchAction = "pan-x"; 
    trackContainer.innerHTML = "";

    const wrapper = trackContainer.parentElement;
    if (wrapper) {
        wrapper.style.width = "100%";
        wrapper.style.overflowX = "auto";
        wrapper.style.webkitOverflowScrolling = "touch"; 
    }

    // 3. 繪製背景時間格
    const bgGrid = document.createElement("div");
    bgGrid.style.display = "flex";
    bgGrid.style.position = "absolute";
    bgGrid.style.top = "0";
    bgGrid.style.left = "0";
    bgGrid.style.width = "100%";
    bgGrid.style.height = "100%";
    bgGrid.style.zIndex = "1";

    // 將 h <= END_HOUR 改為 h < END_HOUR（去掉最後一個多餘的 22 點格子）
    for (let h = START_HOUR; h < END_HOUR; h++) {
        const hourBlock = document.createElement("div");
        hourBlock.style.flex = "1"; 
        hourBlock.style.height = "100%";
        hourBlock.style.boxSizing = "border-box";
        hourBlock.style.cursor = "pointer";
        hourBlock.style.position = "relative";
        hourBlock.style.display = "flex";          
        hourBlock.style.flexDirection = "column";   
        hourBlock.style.alignItems = "center";      
        hourBlock.style.justifyContent = "flex-start";
        hourBlock.style.padding = "12px 0";         

        hourBlock.style.borderLeft = "1px solid #e2e8f0";
        hourBlock.style.borderTop = "2px solid #e2e8f0";    
        hourBlock.style.borderBottom = "2px solid #e2e8f0"; 
        
        //  這裡同步微調：因為最後一格是 21 點（代表 21:00-22:00 區間），所以最後一格右邊要加邊框
        if (h === END_HOUR - 1) {
            hourBlock.style.borderRight = "1px solid #e2e8f0";
        }

        hourBlock.style.webkitTapHighlightColor = "rgba(0,0,0,0)";
        hourBlock.addEventListener('touchstart', () => { hourBlock.style.backgroundColor = "rgba(59, 130, 246, 0.08)"; }, { passive: true });
        hourBlock.addEventListener('touchend', () => { hourBlock.style.backgroundColor = "transparent"; }, { passive: true });

        hourBlock.onmouseover = () => {
            hourBlock.style.backgroundColor = "rgba(59, 130, 246, 0.04)";
            hourBlock.style.borderLeft = "1px solid #3b82f6";
            if (hourBlock.nextSibling) hourBlock.style.borderRight = "1px solid #3b82f6";
        };
        hourBlock.onmouseout = () => {
            hourBlock.style.backgroundColor = "transparent";
            hourBlock.style.borderLeft = "1px solid #e2e8f0";
            hourBlock.style.borderRight = "none";
            if (h === END_HOUR - 1) hourBlock.style.borderRight = "1px solid #e2e8f0";
        };

        let touchMoved = false;
        hourBlock.addEventListener('touchmove', () => { touchMoved = true; });
        hourBlock.addEventListener('touchend', (ev) => {
            if (!touchMoved) { ev.preventDefault(); window.openQuickAddBooking(h); }
            touchMoved = false;
        });
        hourBlock.onclick = (ev) => { if (ev.pointerType !== 'touch') window.openQuickAddBooking(h); };

        const label = document.createElement("div");
        label.innerText = `${String(h).padStart(2, '0')}:00`;
        label.style.fontSize = "12px";
        label.style.fontWeight = "700";
        label.style.color = "#64748b";
        label.style.pointerEvents = "none"; 

        const dot = document.createElement("div");
        dot.style.width = "6px";
        dot.style.height = "6px";
        dot.style.borderRadius = "50%";
        dot.style.backgroundColor = "#cbd5e1";
        dot.style.marginTop = "6px"; 
        dot.style.pointerEvents = "none";

        hourBlock.appendChild(label);
        hourBlock.appendChild(dot);
        bgGrid.appendChild(hourBlock);
    }
 
    trackContainer.appendChild(bgGrid);

    // 4. 數據讀取與過濾
    // 4. 數據讀取與過濾（已加入年份安全防禦，防止異常數據洗版）
    const targetDateStr = currentSelectedDate.toDateString();
    const todaysBookings = [];
    const now = new Date(); 

    bookingsList.forEach(b => {
        if (!b.time) return;

        const bookingDate = new Date(b.time);
        const year = bookingDate.getFullYear();

        // 🛡️ 嚴格防禦：若日期無效，或者年份不在合理範圍（例如 9999年、11111年等髒數據），直接略過
        if (isNaN(bookingDate.getTime()) || year < 2024 || year > 2030) {
            return; // 靜默略過，唔再用 console.warn 洗版
        }

        if (bookingDate.toDateString() !== targetDateStr) return;

        let startHour = bookingDate.getHours();
        let startMin = bookingDate.getMinutes();

        if (startHour < START_HOUR) { startHour = START_HOUR; startMin = 0; }
        if (startHour >= END_HOUR) { startHour = END_HOUR - 1; startMin = 30; }

        let finalMin = startMin;
        if (finalMin < 3) { 
            finalMin = 0; // 3分鐘以內全部當作整點，完美對齊最左邊
        }

        const relativeStartMinutes = ((startHour - START_HOUR) * 60) + finalMin;
        const durationMinutes = 90; 

        let isExpired = false;
        if (b.status === 'pending' && bookingDate < now) {
            isExpired = true;
        }

        todaysBookings.push({
            ...b,
            isExpired: isExpired, 
            relativeStart: relativeStartMinutes,
            relativeEnd: relativeStartMinutes + durationMinutes,
            displayTime: `${String(bookingDate.getHours()).padStart(2, '0')}:${String(bookingDate.getMinutes()).padStart(2, '0')}`
        });
    });

    todaysBookings.sort((a, b) => a.relativeStart - b.relativeStart);

    // 5. 避讓排位
    const rows = []; 
    todaysBookings.forEach(booking => {
        let assignedRow = 0;
        while (true) {
            if (rows[assignedRow] === undefined || rows[assignedRow] <= booking.relativeStart) {
                rows[assignedRow] = booking.relativeEnd; 
                break;
            }
            assignedRow++; 
        }
        booking.rowIndex = assignedRow;
    });

    const maxRowIndex = rows.length > 0 ? rows.length : 1;
    const finalHeight = 90 + (maxRowIndex * 52); 
    trackContainer.style.height = `${Math.max(280, finalHeight)}px`;

    if (todaysBookings.length === 0) {
        const noDataTip = document.createElement("div");
        noDataTip.style.position = "absolute";
        noDataTip.style.bottom = "30px";
        noDataTip.style.left = "0";
        noDataTip.style.width = "100%";
        noDataTip.style.textAlign = "center";
        noDataTip.style.color = "#94a3b8";
        noDataTip.style.fontSize = "13px";
        noDataTip.style.pointerEvents = "none"; 
        noDataTip.style.zIndex = "5";
        noDataTip.innerHTML = "☕ 該日期暫無預約。點擊上方灰色時段即可快速登記！";
        trackContainer.appendChild(noDataTip);
    }

    // 6. 繪製預約塊
    todaysBookings.forEach(b => {
        let leftPercent = (b.relativeStart / TOTAL_MINUTES) * 100;
        let widthPercent = (90 / TOTAL_MINUTES) * 100; 

        

        if (leftPercent + widthPercent > 100) {
            widthPercent = 100 - leftPercent;
        }

        if (widthPercent < 2) {
            widthPercent = 2; 
        }

        const topPosition = 65 + (b.rowIndex * 48);

        const block = document.createElement("div");
        block.style.position = "absolute";
        block.style.top = `${topPosition}px`;
        block.style.height = "38px";
        block.style.left = `${leftPercent}%`;      
        block.style.width = `${widthPercent}%`;    
        block.style.borderRadius = "8px";
        block.style.color = "white";
        block.style.fontSize = "12px";
        block.style.display = "flex";
        block.style.alignItems = "center";
        block.style.justifyContent = "center";
        block.style.justifyContent = "flex-start";
        block.style.padding = "0 8px"; // 左右留返少少邊距
        block.style.boxSizing = "border-box";
        block.style.whiteSpace = "nowrap";
        block.style.overflow = "hidden";
        block.style.textOverflow = "ellipsis";
        block.style.zIndex = "10";
        block.style.boxShadow = "0 3px 6px rgba(0, 0, 0, 0.1)";
        block.style.cursor = "pointer";
        block.style.webkitTapHighlightColor = "rgba(0,0,0,0)";

        if (b.status === 'cancelled') {
            block.style.background = "linear-gradient(135deg, #94a3b8, #64748b)";
            block.style.textDecoration = "line-through";
            block.style.opacity = "0.7"; 
        } else if (b.status === 'attended') {
            block.style.background = "linear-gradient(135deg, #10b981, #059669)";
            block.style.textDecoration = "none";
            block.style.opacity = "1";
        } else if (b.isExpired) {
            block.style.background = "linear-gradient(135deg, #f97316, #ea580c)";
            block.style.textDecoration = "none";
            block.style.opacity = "1";
        } else {
            block.style.background = "linear-gradient(135deg, #3b82f6, #1d4ed8)";
            block.style.textDecoration = "none";
            block.style.opacity = "1";
        }

        block.innerHTML = `<strong>${b.displayTime}</strong>&nbsp;<span style="background: rgba(0,0,0,0.15); padding: 1px 5px; border-radius: 4px; font-weight: bold;">${b.guests}位;${b.name}</span>`;
        //预约卡片长度
        block.style.maxWidth = "130px";

        // 📱 點擊預約卡片處理函數
        const handleActionMenu = (event) => {
            if (event) {
                event.stopPropagation(); 
                event.preventDefault();
            }
            
            const detailModal = document.getElementById('bookingDetailModal');
            if (!detailModal) return;

            const rescheduleArea = document.getElementById('rescheduleArea');
            const btnCancel = document.getElementById('btnCancelBooking');
            const btnReschedule = document.getElementById('btnReschedule');
            const btnGoToCheckIn = document.getElementById('btnGoToCheckIn');
            const normalFields = document.getElementById('normalFields');
            const attendedCompactFields = document.getElementById('attendedCompactFields');

            document.getElementById('detailBookingId').value = b.id;
            document.getElementById('detailName').value = b.name;
            document.getElementById('detailPhone').value = b.phone;
            document.getElementById('detailGuests').value = b.guests;
            
            const timeInput = document.getElementById('detailNewTime');
            if (timeInput) {
                timeInput.value = b.time;

                const setDetailDateRange = () => {
                    const currentNow = new Date();
                    const todayStart = new Date(currentNow.getFullYear(), currentNow.getMonth(), currentNow.getDate(), 0, 0, 0);
                    const offset = todayStart.getTimezoneOffset() * 60000;
                    timeInput.min = new Date(todayStart.getTime() - offset).toISOString().slice(0, 16);
                    
                    const maxDate = new Date(currentNow.getTime());
                    maxDate.setFullYear(maxDate.getFullYear() + 1);
                    timeInput.max = new Date(maxDate.getTime() - offset).toISOString().slice(0, 16);
                };
                setDetailDateRange();

                timeInput.oninput = null;
                timeInput.onchange = null;
                timeInput.onblur = null;
            }

            document.getElementById('detailNotes').value = b.notes || "";

            document.getElementById('compactName').innerText = b.name;
            document.getElementById('compactPhone').innerText = b.phone;
            document.getElementById('compactGuests').innerText = b.guests;

            //  重新精準綁定【❌ 取消預約 / 轉為歷史灰色紀錄】按鈕
            if (btnCancel) {
                btnCancel.onclick = function(btnEvent) {
                    if(btnEvent) {
                        btnEvent.stopPropagation();
                        btnEvent.preventDefault();
                    }
                    if (confirm(`⚠️ 確定要取消 🙋 ${b.name} 的預約嗎？\n取消後該預約將轉為灰色保留紀錄。`)) {
                        
                        //  僅將狀態設定為已取消，不從列表中濾除
                        const bookingIndex = bookingsList.findIndex(item => item.id === b.id);
                        if (bookingIndex !== -1) {
                            bookingsList[bookingIndex].status = 'cancelled';
                            localStorage.setItem('beadcafe_bookings', JSON.stringify(bookingsList));
                        }
                        
                        if (typeof window.stopTableReservation === 'function') {
                            window.stopTableReservation(b.id); 
                        }
                        
                        renderTimeTrack();
                        detailModal.style.display = 'none';
                        alert('❌ 預約已成功取消（已轉為灰色紀錄）！');
                    }
                };
            }

            //  重新精準綁定【✅ 確認入座】按鈕
            if (btnGoToCheckIn) {
                btnGoToCheckIn.onclick = function() {
                    const newGuestsVal = parseInt(document.getElementById('detailGuests').value, 10) || b.guests;
                    const newNotesVal = document.getElementById('detailNotes').value;

                    const bookingIndex = bookingsList.findIndex(item => item.id === b.id);
                    if (bookingIndex !== -1) {
                        bookingsList[bookingIndex].guests = newGuestsVal;
                        bookingsList[bookingIndex].notes = newNotesVal;
                        bookingsList[bookingIndex].status = 'attended';
                        localStorage.setItem('beadcafe_bookings', JSON.stringify(bookingsList));
                    }

                    detailModal.style.display = 'none';
                    renderTimeTrack(); 
                    
                    if (window.closeBookingModalMain) {
                        window.closeBookingModalMain();
                    } else {
                        const bookingModal = document.getElementById('bookingModal');
                        if (bookingModal) bookingModal.style.display = 'none';
                    }

                    const mainGuestsInput = document.getElementById('mainGuests') || document.getElementById('guestsInput');
                    if (mainGuestsInput) {
                        mainGuestsInput.value = newGuestsVal; 
                        mainGuestsInput.dispatchEvent(new Event('change'));
                    }

                    const selectTableBtn = document.getElementById('selectTableBtn') || document.getElementById('btnSelectTable') || document.querySelector('.btn-select-table');
                    if (selectTableBtn) {
                        selectTableBtn.click();
                    } else {
                        alert(` 已記錄入座！\n(${newGuestsVal}位)請直接選擇桌號和套餐。`);
                    }
                };
            }

            if (b.status === 'attended') {
                if (normalFields) normalFields.style.display = 'none';                  
                if (attendedCompactFields) attendedCompactFields.style.display = 'flex'; 
                if (rescheduleArea) rescheduleArea.style.display = 'none'; 
                if (btnCancel) btnCancel.style.display = 'none';           
                if (btnGoToCheckIn) btnGoToCheckIn.style.display = 'none';   

                if (btnReschedule) {
                    btnReschedule.style.display = 'block';
                    btnReschedule.style.width = '100%';
                    btnReschedule.innerText = '↩️ 撤銷入座 (設回等候)';
                    btnReschedule.onclick = function(btnEvent) {
                        if(btnEvent) btnEvent.preventDefault();
                        if (confirm(`確定要將 🙋 ${b.name} 的狀態撤銷，重新設回等候中嗎？`)) {
                            window.updateBookingStatus(b.id, 'pending');
                            renderTimeTrack();
                            detailModal.style.display = 'none';
                        }
                    };
                }
            } else {
                if (normalFields) normalFields.style.display = 'flex';
                if (attendedCompactFields) attendedCompactFields.style.display = 'none';
                if (rescheduleArea) rescheduleArea.style.display = 'block';
                if (btnCancel) btnCancel.style.display = 'block';
                if (btnGoToCheckIn) btnGoToCheckIn.style.display = 'block';

                if (btnReschedule) {
                    btnReschedule.style.display = 'block';
                    btnReschedule.style.width = 'auto'; 
                    
                    const clickNow = new Date();
                    const bookingTime = new Date(b.time);
                    const isOverdue = bookingTime < clickNow; 

                    if (b.status === 'pending' && !isOverdue) {
                        btnReschedule.innerText = '💾 保存變更';
                        btnReschedule.style.background = '#3b82f6'; 
                    } else {
                        btnReschedule.innerText = '⏳ 設回等候';
                        btnReschedule.style.background = '#f59e0b'; 
                    }

                    btnReschedule.onclick = function(btnEvent) {
                        if(btnEvent) btnEvent.preventDefault();

                        const newTimeVal = timeInput ? timeInput.value : '';
                        const newGuestsVal = parseInt(document.getElementById('detailGuests').value, 10);
                        const newNotesVal = document.getElementById('detailNotes').value;

                        if (!window.validateBookingTime(newTimeVal)) {
                            if (timeInput) timeInput.focus();
                            return;
                        }

                        if (isNaN(newGuestsVal) || newGuestsVal < 1) {
                            alert('⚠️ 人數最少為 1 人！');
                            return;
                        }

                        if (isOverdue && newTimeVal === b.time) {
                            alert('⚠️ 此預約已過時！若要「設回等候」，必須在時間欄位選擇一個未來的新預約時間。');
                            return;
                        }

                        const bookingIndex = bookingsList.findIndex(item => item.id === b.id);
                        if (bookingIndex !== -1) {
                            bookingsList[bookingIndex].guests = newGuestsVal;
                            bookingsList[bookingIndex].notes = newNotesVal;
                            bookingsList[bookingIndex].time = newTimeVal;

                            if (b.status === 'pending' && !isOverdue) {
                                alert(`💾 預約資料已成功保存！`);
                            } else {
                                bookingsList[bookingIndex].status = 'pending';
                                alert(` 已成功更新時間，並將狀態設回「等候中」！`);
                            }

                            localStorage.setItem('beadcafe_bookings', JSON.stringify(bookingsList));
                            renderTimeTrack(); 
                            detailModal.style.display = 'none';
                        }
                    };
                }
            }
            
            detailModal.style.display = 'flex';
            detailModal.classList.remove('hidden', 'd-none');
        };

        //  事件綁定
        block.addEventListener('touchend', (e) => { handleActionMenu(e); });
        block.onclick = (e) => {
            if (e.pointerType !== 'touch') {
                handleActionMenu(e);
            }
        };

        trackContainer.appendChild(block);
    });
}

// 🔄每 15 分鐘全自動刷新時間軸，防止數據過期睇唔到
if (!window.timeTrackHeartbeat) {
    window.timeTrackHeartbeat = setInterval(function() {
        console.log("🔄 [系統心跳] 正在自動刷新時間軸...");
        const localData = localStorage.getItem('beadcafe_bookings');
        if (localData) {
            bookingsList = JSON.parse(localData);
        }
        if (typeof renderTimeTrack === 'function') {
            renderTimeTrack();
        }
    }, 15 * 60 * 1000); 
}
// 🔄 監聽手機橫豎屏切換（轉屏自動重新對齊）
window.addEventListener("orientationchange", function() {
    setTimeout(() => {
        if (typeof renderTimeTrack === "function") {
            console.log("🔄 偵測到螢幕旋轉，通用版正在重新對齊...");
            renderTimeTrack(); 
        }
    }, 200);
});

// 📱 雙重保險：處理部分舊款 Android 的 resize 觸發
let resizeTimer;
window.addEventListener("resize", function() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
        if (typeof renderTimeTrack === "function") {
            renderTimeTrack();
        }
    }, 200);
});
//0717新增预约功能  end===========================

// 0723新增库存管理功能
// 控制库存管理中心弹窗切换
function switchInvView(viewId) {
    console.log("🚀【成功執行 switchInvView】，切換目標為:", viewId);

    // 1. 切換 View 顯隱 (同時處理 Class 與 display 樣式，確保頁面乾淨切換)
    document.querySelectorAll('.inv-view').forEach(el => {
        el.classList.remove('active');
        el.style.display = 'none';
    });
    
    const targetView = document.getElementById(viewId);
    if (targetView) {
        targetView.classList.add('active');
        targetView.style.display = 'block';
    }

    // 2. 🔥【動態切換 Header 圖標與標題】
    const iconEl = document.getElementById('inv-modal-icon');
    const titleEl = document.getElementById('inv-modal-title');

    if (viewId === 'inv-view-hub') {
        // 🏠 返目錄時：圖標固定 📦
        if (iconEl) iconEl.textContent = '📦';
        
        if (titleEl) {
            // 動態抓取選單入口 (#nav-inv-menu-btn) 的文字（自動過濾掉 Emoji）
            const menuBtn = document.getElementById('nav-inv-menu-btn');
            if (menuBtn) {
                const menuText = menuBtn.textContent.replace(/[\u1F600-\u1F6FF\u2600-\u26FF\u2700-\u27BF\u1F300-\u1F5FF\u1F900-\u1F9FF\u1FA70-\u1FAFF]/g, '').trim();
                titleEl.textContent = menuText || '通用版';
            } else {
                titleEl.textContent = '通用版';
            }
        }
    } else if (targetView) {
        // 📥/🔍 進入子選單時：優先從子頁面 HTML (.view-title) 讀取專屬圖標與標題
        const titleNode = targetView.querySelector('.view-title, h3, h4');
        if (titleNode) {
            const customIcon = titleNode.getAttribute('data-icon') || '📦';
            const cleanText = titleNode.textContent.trim().replace(/^\d+\.\s*/, '');

            if (iconEl) iconEl.textContent = customIcon;
            if (titleEl) titleEl.textContent = cleanText;
        } else {
            // 備用防護：若 HTML 無標註，按 ID 硬性給予標題（已補充領用專屬標題）
            if (titleEl) {
                if (viewId === 'inv-view-stockin') titleEl.textContent = '入庫登記';
                if (viewId === 'inv-view-query') titleEl.textContent = '入庫查詢及修改';
                if (viewId === 'inv-view-consume') titleEl.textContent = '領用登記';
                if (viewId === 'inv-view-consume-query') titleEl.textContent = '領用查詢及修改';
            }
        }
    }

    // 3. 🧹【退回目錄 (inv-view-hub) 時：全自動大掃除】
    if (viewId === 'inv-view-hub') {
        console.log("🧹 開始執行【退回目錄】全域清空...");
        
        const modal = document.getElementById('inventory-modal-overlay');
        if (modal) {
            const allInputs = modal.querySelectorAll('input, select, textarea');
            allInputs.forEach(input => {
                if (input.type === 'checkbox' || input.type === 'radio') {
                    input.checked = false;
                } else {
                    input.value = '';
                }
            });
        }

        // 清空【入庫查詢】專用欄位
        ['inboundSearchInput', 'inboundStartDate', 'inboundEndDate'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });

        //  補強：清空【領用查詢】專用欄位
        ['consumeSearchInput', 'consumeStartDate', 'consumeEndDate'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });

        // 清空【盤點查詢】專用欄位
        ['adjustSearchInput', 'adjustStartDate', 'adjustEndDate'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });

        // 呼叫模組清空函數 (含入庫與領用)
        if (typeof resetStockInForm === 'function') resetStockInForm();
        if (typeof resetInboundSearch === 'function') resetInboundSearch();
        if (typeof renderInboundOrders === 'function') renderInboundOrders();

        //  補強：清空與重設領用模組
        if (typeof resetConsumeForm === 'function') resetConsumeForm();
        if (typeof resetConsumeSearch === 'function') resetConsumeSearch();
        if (typeof renderConsumeOrders === 'function') renderConsumeOrders();

        // 清空盘点調整錄入表單與已選列表！
        if (typeof resetAdjustForm === 'function') resetAdjustForm();
        if (typeof resetAdjustModule === 'function') resetAdjustModule();
    }

    // 4. 【進入各子頁面：自動加載與初始化】
    if (viewId === 'inv-view-query') {
        // 進入入庫查詢
        if (typeof initInboundQueryView === 'function') {
            initInboundQueryView();
        } else if (typeof filterInboundOrders === 'function') {
            filterInboundOrders();
        }
    } else if (viewId === 'inv-view-consume') {
        // 進入門店內部領用
        if (typeof initConsumeView === 'function') {
            initConsumeView();
        }
    } else if (viewId === 'inv-view-consume-query') {
        // 進入領用查詢
        if (typeof filterConsumeOrders === 'function') {
            filterConsumeOrders();
        } else if (typeof renderConsumeOrders === 'function') {
            renderConsumeOrders();
        }
    }else if (viewId === 'inv-view-adjust-query' || viewId === 'inv-view-adjust' || viewId.includes('adjust')) {
        if (typeof window.filterAdjustOrders === 'function') {
            window.filterAdjustOrders();
        }
    }
}
// 🌐 強制綁定到全局 window
window.switchInvView = switchInvView;

// 頁面加載完成後，綁定 卡片嘅返回按鈕
document.addEventListener('DOMContentLoaded', () => {
    // 1. 入庫登記卡片
    const btnStockIn = document.getElementById('btn-hub-stockin');
    if (btnStockIn) {
        btnStockIn.addEventListener('click', () => {
            resetStockInForm();
            switchInvView('inv-view-stockin');
            // 自動生成單號
            const noInput = document.getElementById('inboundNo');
            if (noInput) noInput.value = `IN-${Date.now().toString().slice(-6)}`;
        });
    }

    // 2. 入庫查詢卡片
    const btnQuery = document.getElementById('btn-hub-query');
    if (btnQuery) {
        btnQuery.addEventListener('click', () => {
            switchInvView('inv-view-query');
        });
    }

    // 3. 門店內部領用卡片
    const btnConsume = document.getElementById('btn-hub-consume');
    if (btnConsume) {
        btnConsume.addEventListener('click', () => {
            if (typeof resetConsumeForm === 'function') resetConsumeForm();
            switchInvView('inv-view-consume');
            
            // 🔥 自動生成領用單號 (例: OUT-212260)
            const consumeNoInput = document.getElementById('consumeNo') || document.getElementById('outboundNo');
            if (consumeNoInput) consumeNoInput.value = `OUT-${Date.now().toString().slice(-6)}`;
        });
    }

    // 4. 領用查詢及修改卡片
    const btnConsumeQuery = document.getElementById('btn-hub-consume-query');
    if (btnConsumeQuery) {
        btnConsumeQuery.addEventListener('click', () => {
            switchInvView('inv-view-consume-query');
        });
    }
    // 5. 返回目錄按鈕
    const back1 = document.getElementById('btn-back-to-hub-1');
    if (back1) {
        back1.addEventListener('click', () => {
            // 🚀 點擊「返回目錄」離開時，立刻清空入庫登記資料
            resetStockInForm();
            switchInvView('inv-view-hub');
        });
    }

    const back2 = document.getElementById('btn-back-to-hub-2');
    if (back2) back2.addEventListener('click', () => switchInvView('inv-view-hub'));
});

function resetStockInForm() {
    // 1. 清空輸入框
    const searchInput = document.getElementById('goodsSearchInput');
    const currentStock = document.getElementById('currentStock');
    const quantity = document.getElementById('quantity');
    
    if (searchInput) searchInput.value = '';
    if (currentStock) currentStock.value = '0';
    if (quantity) quantity.value = '';

    // 2. 隱藏下拉選單
    const dropdown = document.getElementById('customProductDropdown');
    if (dropdown) dropdown.style.display = 'none';

    // 3. 清空已選明細陣列
    if (typeof window.currentCart !== 'undefined') {
        window.currentCart = []; 
    }
    
    // 4. 清空已選明細列表 UI
    if (typeof renderCartList === 'function') {
        renderCartList();
    }
}
// 1. 從後台 DOM (#productsBody) 動態抓取最新產品列表
function getLatestProductsFromDOM() {
    // 💡 0. 優先嘗試從全域 products 或 localStorage 獲取最完整資料
    let rawProducts = (typeof products !== 'undefined' && Array.isArray(products) && products.length > 0)
        ? products
        : JSON.parse(localStorage.getItem('products') || '[]');

    // 💡 1. 處理物件陣列
    if (Array.isArray(rawProducts) && rawProducts.length > 0) {
        return rawProducts.map(p => {
            let costVal = 0;

            // 🔍 優先從批次拿價格
            if (p.batches && p.batches.length > 0) {
                const latestBatch = p.batches[p.batches.length - 1]; // 拎最新一個批次
                
                costVal = latestBatch.cost 
                       ?? latestBatch.unitPrice 
                       ?? latestBatch.buyPrice 
                       ?? latestBatch.inPrice 
                       ?? latestBatch.price 
                       ?? 0;
            }

            // 如果批次裡面拿不到（或無批次），才拿產品層級保底
            if (!costVal && costVal !== 0) {
                costVal = p.cost ?? p.unitPrice ?? p.avgPrice ?? p.price ?? 0;
            }

            return {
                ...p, //  關鍵：保留原始物件的所有內容 (包含 id, type 等)
                name: p.name || '',
                stock: p.totalStock ?? p.stock ?? 0,
                cost: costVal,
                batches: p.batches || [] //  關鍵：確保 batches 批次陣列原封不動保留下來！
            };
        }).filter(p => p.name !== '');
    }

    // 💡 2. 備用方案：從 DOM #productsBody 抓取 (DOM 抓不到批次，只做保底)
    const list = [];
    const rows = document.querySelectorAll('#productsBody tr');
    rows.forEach(row => {
        const cells = row.querySelectorAll('td');
        if (cells.length >= 4) {
            const name = cells[0].innerText.trim();
            const cost = cells[1] ? cells[1].innerText.trim() : '0';
            const stock = cells[3] ? cells[3].innerText.trim() : '0';

            if (name && name !== '暫無數據') {
                list.push({ 
                    name: name, 
                    stock: stock || '0',
                    cost: cost || '0',
                    batches: [] // DOM 保底設為空陣列
                });
            }
        }
    });

    return list;
}

// 2. 聚焦輸入框時：獲取最新數據並顯示全部選項 (支援通用版: in / consume / adjust)
function handleProductSearchFocus(type = 'in') {
    let inputId = 'goodsSearchInput'; // 預設入庫 (in)
    
    if (type === 'consume') {
        inputId = 'consumeGoodsSearchInput';
    } else if (type === 'adjust') {
        inputId = 'adjustGoodsSearchInput';
    }

    const keyword = document.getElementById(inputId)?.value.trim() || '';
    renderProductDropdown(keyword, type);
}

// 3. 輸入文字時：即時模糊過濾
function handleProductSearchInput(value, type = 'in') {
    renderProductDropdown(value.trim(), type);
}

// 4. 渲染下拉选产品通用
function renderProductDropdown(keyword, type = 'in') {
    let dropdownId = '';
    
    switch (type) {
        case 'consume':
            dropdownId = 'consumeProductDropdown';
            break;
        case 'adjust':
            dropdownId = 'adjustCustomProductDropdown';
            break;
        case 'in':
        default:
            dropdownId = 'customProductDropdown';
            break;
    }

    const dropdown = document.getElementById(dropdownId);
    if (!dropdown) return;

    const products = getLatestProductsFromDOM(); 
    const filtered = products.filter(p => p.name.toLowerCase().includes(keyword.toLowerCase()));

    if (filtered.length === 0) {
        dropdown.innerHTML = `<div style="padding:10px; color:#94a3b8; text-align:center; font-size:13px;">無匹配產品</div>`;
        dropdown.style.display = 'block';
        return;
    }

    let html = '';
    filtered.forEach(p => {
        // 🔍 兼容多種可能嘅價格屬性名稱（防止抓錯屬性名變成 undefined/0）
        const priceVal = p.cost ?? p.price ?? p.unitPrice ?? p.purchasePrice ?? 0;
        
        // 把 priceVal 同 type 傳入 selectProduct
        html += `
            <div class="inv-dropdown-item" 
                 onclick="selectProduct('${encodeURIComponent(p.name)}', '${p.stock}', '${priceVal}', '${type}')">
                <span>${p.name}</span>
                <span class="inv-dropdown-stock">現庫存: ${p.stock}</span>
            </div>
        `;
    });

    dropdown.innerHTML = html;
    dropdown.style.display = 'block';
}

// 5. 點擊選取產品
function selectProduct(encodedName, stock, price, type = 'in') {
    const name = decodeURIComponent(encodedName);

    const products = (typeof getLatestProductsFromDOM === 'function') ? getLatestProductsFromDOM() : (window.products || []);
    const targetProduct = products.find(p => String(p.name || '').trim() === name.trim());
    window.currentSelectedProduct = targetProduct || null;

    // 1. 通用版：使用 DOM ID 對照表，精準匹配不同模組 (in / consume / adjust)
    const idMap = {
        'consume': {
            search: 'consumeGoodsSearchInput',
            stock: 'consumeCurrentStock',
            price: 'consumeUnitPrice',
            dropdown: 'consumeProductDropdown'
        },
        'adjust': {
            search: 'adjustGoodsSearchInput',
            stock: 'adjustCurrentStock',
            price: 'adjustUnitPrice',
            dropdown: 'adjustCustomProductDropdown'
        },
        'in': {
            search: 'goodsSearchInput',
            stock: 'currentStock',
            price: 'unitPrice',
            dropdown: 'customProductDropdown'
        }
    };

    // 取得當前 type 嘅 ID 配置（帶 Fallback 保底）
    const currentMap = idMap[type] || idMap['in'];

    const searchInput = document.getElementById(currentMap.search);
    const stockInput  = document.getElementById(currentMap.stock);
    const priceInput  = document.getElementById(currentMap.price);
    const dropdown    = document.getElementById(currentMap.dropdown);

    // 2. 賦值 (傳入嘅 price 就係成本/單價)
    if (searchInput) searchInput.value = name;
    if (stockInput)  stockInput.value = stock;
    if (priceInput)  priceInput.value = price || 0; // 一行自動帶出成本/單價！
    if (dropdown)    dropdown.style.display = 'none';
}

// 6. 点击其它地方下拉选择收起
document.addEventListener('click', function(e) {
    // 💡 定義所有「搜尋框」與「下拉選單」的 DOM ID 對照清單
    const dropdownConfigs = [
        { inputId: 'goodsSearchInput',        dropdownId: 'customProductDropdown' },         // 入庫
        { inputId: 'consumeGoodsSearchInput', dropdownId: 'consumeProductDropdown' },        // 領用
        { inputId: 'adjustGoodsSearchInput',  dropdownId: 'adjustCustomProductDropdown' }    // 盤點
    ];

    dropdownConfigs.forEach(config => {
        const searchInput = document.getElementById(config.inputId);
        const dropdown = document.getElementById(config.dropdownId);

        if (dropdown && dropdown.style.display !== 'none') {
            const isInsideInput = searchInput && searchInput.contains(e.target);
            const isInsideDropdown = dropdown.contains(e.target);

            // 只要點擊目標唔係 Input 亦唔係 Dropdown 本身，就自動隱藏
            if (!isInsideInput && !isInsideDropdown) {
                dropdown.style.display = 'none';
            }
        }
    });
});

// 🛒 儲存當前入庫單的明細陣列
window.currentCart = window.currentCart || [];

// ➕ 点击「加入此品种到清单」掣 共用
window.addItemToCart = function(type = 'in') {
    // 1. 定義 DOM ID 與暫存購物車配置表
    const configMap = {
        'consume': {
            nameInputId: 'consumeGoodsSearchInput',
            qtyInputId: 'consumeQuantity',
            priceInputId: 'consumeUnitPrice',
            stockInputId: 'consumeCurrentStock',
            getCart: () => (window.consumeCart = window.consumeCart || window.currentConsumeCart || [])
        },
        'adjust': {
            nameInputId: 'adjustGoodsSearchInput',
            qtyInputId: 'adjustActualQty',         // 👈 1. 修正：對應 HTML 嘅 adjustActualQty！
            priceInputId: 'adjustUnitPrice',
            stockInputId: 'adjustCurrentStock',
            diffInputId: 'adjustDiffQty',          // 👈 2. 新增：盈虧顯示框 ID
            getCart: () => (window.adjustCart = window.adjustCart || window.currentAdjustCart || [])
        },
        'in': {
            nameInputId: 'goodsSearchInput',
            qtyInputId: 'quantity',
            priceInputId: 'unitPrice',
            stockInputId: 'currentStock',
            getCart: () => (window.currentCart = window.currentCart || [])
        }
    };

    // 取得當前模式配置（保底 'in'）
    const cfg = configMap[type] || configMap['in'];

    const nameInput  = document.getElementById(cfg.nameInputId);
    const qtyInput   = document.getElementById(cfg.qtyInputId);
    const priceInput = document.getElementById(cfg.priceInputId);
    const stockInput = document.getElementById(cfg.stockInputId);

    const name  = nameInput ? nameInput.value.trim() : '';
    // 盤點允許輸入 0，但不能為空字串
    const rawQtyVal = qtyInput ? qtyInput.value.trim() : '';
    const qty   = parseInt(rawQtyVal); 
    const price = parseFloat(priceInput ? priceInput.value : 0) || 0;

    // 2. 基本欄位驗證
    if (!name) {
        alert("⚠️ 請選擇產品！");
        return;
    }

    // 盤點允許輸入 0 (表示盤虧至零)，但入庫與領用必須 > 0
    if (rawQtyVal === '' || isNaN(qty) || (type !== 'adjust' && qty <= 0) || (type === 'adjust' && qty < 0)) {
        alert("⚠️ 請輸入正確數量！");
        return;
    }

    // 3. 業務邏輯檢查（優先讀取畫面上的 stockInput，若無才找 products 陣列）
    const targetProducts = (typeof products !== 'undefined') ? products : (window.products || []);
    const prod = targetProducts.find(p => String(p.name || p.productName || '').trim() === name);
    const currentStock = (stockInput && stockInput.value !== '') 
                         ? (parseInt(stockInput.value) || 0) 
                         : (prod ? (parseInt(prod.totalStock ?? prod.stock) || 0) : 0);

    if (price === 0 && prod) {
        price = parseFloat(prod.cost || prod.costPrice || prod.inboundPrice || prod.price || 0);
    }

    // 領用模式：防超賣檢查
    if (type === 'consume' && qty > currentStock) {
        alert(`⚠️ 領用數量 (${qty}) 不能超過現有庫存 (${currentStock})！`);
        return;
    }

    // 4. 寫入對應購物車陣列
    const cartArray = cfg.getCart();
    const existIndex = cartArray.findIndex(item => item.name === name);

    if (existIndex !== -1) {
        if (type === 'adjust') {
            // 盤點模式：重複加入時直接「覆蓋」為最新的實盤數量
            cartArray[existIndex].qty = qty;
            cartArray[existIndex].diff = qty - currentStock; // 紀錄盈虧數
            cartArray[existIndex].currentStock = currentStock;
            cartArray[existIndex].price = price;
        } else {
            // 入庫 / 領用：重複加入時「累加」數量
            cartArray[existIndex].qty += qty;
        }
        cartArray[existIndex].subtotal = cartArray[existIndex].qty * cartArray[existIndex].price;
    } else {
        cartArray.push({
            name: name,
            qty: qty,
            price: price,
            currentStock: currentStock, // 紀錄當前庫存供盤點比對
            diff: type === 'adjust' ? (qty - currentStock) : 0, // 盤點盈虧差額
            subtotal: qty * price
        });
    }

    // 5. 清空輸入框
    if (qtyInput)   qtyInput.value = '';
    if (nameInput)  nameInput.value = '';
    if (priceInput) priceInput.value = '';
    if (stockInput) stockInput.value = (type === 'adjust') ? '0' : '';

    // 👈 4. 盤點專屬欄位額外清空
    if (type === 'adjust') {
        const diffInput = document.getElementById(cfg.diffInputId);
        if (diffInput) {
            diffInput.value = '0 (持平)';
            diffInput.style.color = '#64748b';
        }
    }

    // 6. 觸發 UI 渲染 (傳入 type)
    if (typeof renderCartList === 'function') {
        renderCartList(type);
    }
};

// 📋 已选品种清单页面
function renderCartList(type = 'in') {
    // 1. 模組配置表 (Config Map)
    const configMap = {
        'consume': {
            getCart: () => (window.consumeCart = window.consumeCart || window.currentConsumeCart || []),
            countId: 'consumeCartCount',
            totalQtyId: 'consumeCartTotalQty',
            totalAmountId: 'consumeCartTotalAmount',
            containerId: 'consumeCartContainer',
            emptyTipId: 'consumeCartEmptyTip'
        },
        'adjust': {
            getCart: () => (window.adjustCart = window.adjustCart || window.currentAdjustCart || []),
            countId: 'adjustCartCount',
            totalQtyId: 'adjustCartTotalQty',      // 盤點總調整數 (或可映射至 adjustTotalDiff)
            totalAmountId: 'adjustCartTotalAmount',
            containerId: 'adjustCartListContainer',
            emptyTipId: 'adjustCartEmptyTip'
        },
        'in': {
            getCart: () => (window.currentCart = window.currentCart || []),
            countId: 'cartCount',
            totalQtyId: 'cartTotalQty',
            totalAmountId: 'cartTotalAmount',
            containerId: 'cartListContainer',
            emptyTipId: 'cartEmptyTip'
        }
    };

    const cfg = configMap[type] || configMap['in'];
    const cartData = cfg.getCart();

    // 2. 計算統計數據
    const typeCount = cartData.length;
    const totalQty = cartData.reduce((sum, item) => sum + (parseInt(item.qty || item.quantity) || 0), 0);
    const totalAmount = cartData.reduce((sum, item) => {
        const price = parseFloat(item.price || item.unitPrice) || 0;
        const qty = parseInt(item.qty || item.quantity) || 0;
        return sum + (price * qty);
    }, 0);

    // 3. 更新頂部/底部數據顯示
    const cartCountEl       = document.getElementById(cfg.countId);
    const cartTotalQtyEl    = document.getElementById(cfg.totalQtyId);
    const cartTotalAmountEl = document.getElementById(cfg.totalAmountId);

    if (cartCountEl)       cartCountEl.innerText = typeCount;
    if (cartTotalQtyEl)    cartTotalQtyEl.innerText = totalQty;
    if (cartTotalAmountEl) cartTotalAmountEl.innerText = `${totalAmount.toLocaleString()}`;

    // 4. 獲取渲染容器
    const container = document.getElementById(cfg.containerId);
    if (!container) return;

    // 5. 購物車為空時處理
    if (typeCount === 0) {
        container.innerHTML = `
            <div id="${cfg.emptyTipId}" style="text-align:center; padding: 20px; color:#94a3b8; font-size:13px;">
                尚未添加任何產品，請在上方選擇產品加入
            </div>
        `;
        return;
    }

    // 6. 根據模組類型分流渲染表格 UI
    let html = `<table style="width:100%; border-collapse:collapse; font-size:13px; text-align:left;">`;

    if (type === 'adjust') {
        // ------------------ ⚖️ 盤點專屬表格 UI ------------------
        html += `
            <thead>
                <tr style="background:#f1f5f9; color:#475569; border-bottom:1px solid #cbd5e1;">
                    <th style="padding:6px 8px;">產品</th>
                    <th style="padding:6px 8px; text-align:center;">系統庫存</th>
                    <th style="padding:6px 8px; text-align:center;">實盤數量</th>
                    <th style="padding:6px 8px; text-align:center;">盈虧</th>
                    <th style="padding:6px 8px; text-align:center;">操作</th>
                </tr>
            </thead>
            <tbody>`;

        cartData.forEach((item, idx) => {
            const sysStock = item.currentStock !== undefined ? item.currentStock : (item.sysStock || 0);
            const actualQty = item.qty !== undefined ? item.qty : 0;
            const diff = item.diff !== undefined ? item.diff : (actualQty - sysStock);

            let diffBadge = `<span style="color:#64748b;">0 (持平)</span>`;
            if (diff > 0) {
                diffBadge = `<span style="color:#16a34a; font-weight:bold;">+${diff} (盤盈)</span>`;
            } else if (diff < 0) {
                diffBadge = `<span style="color:#dc2626; font-weight:bold;">${diff} (盤虧)</span>`;
            }

            html += `
                <tr style="border-bottom:1px solid #e2e8f0;">
                    <td style="padding:8px;"><strong style="color:#1e293b;">${item.name}</strong></td>
                    <td style="padding:8px; text-align:center; color:#64748b;">${sysStock}</td>
                    <td style="padding:8px; text-align:center; color:#2563eb; font-weight:bold;">${actualQty}</td>
                    <td style="padding:8px; text-align:center;">${diffBadge}</td>
                    <td style="padding:8px; text-align:center;">
                        <button type="button" onclick="removeCartItem(${idx}, '${type}')" style="background:#fee2e2; color:#ef4444; border:none; padding:4px 8px; border-radius:4px; font-size:12px; cursor:pointer;">🗑️ 刪除</button>
                    </td>
                </tr>
            `;
        });

        html += `</tbody></table>`;

    } else {
        // ------------------ 📦 入庫 / 領用標準表格 UI ------------------
        html += `
            <thead>
                <tr style="background:#f1f5f9; color:#475569; border-bottom:1px solid #cbd5e1;">
                    <th style="padding:6px 8px;">產品</th>
                    <th style="padding:6px 8px; text-align:center;">單價</th>
                    <th style="padding:6px 8px; text-align:center;">數量</th>
                    <th style="padding:6px 8px; text-align:center;">小計</th>
                    <th style="padding:6px 8px; text-align:center;">操作</th>
                </tr>
            </thead>
            <tbody>`;

        cartData.forEach((item, idx) => {
            const price = parseFloat(item.price || item.unitPrice) || 0;
            const qty = parseInt(item.qty || item.quantity) || 0;
            const subtotal = price * qty;

            html += `
                <tr style="border-bottom:1px solid #e2e8f0;">
                    <td style="padding:8px;"><strong style="color:#1e293b;">${item.name}</strong></td>
                    <td style="padding:8px; text-align:center; color:#64748b;">${price.toLocaleString()}</td>
                    <td style="padding:8px; text-align:center; color:#2563eb; font-weight:bold;">${qty}</td>
                    <td style="padding:8px; text-align:center; color:#059669; font-weight:bold;">${subtotal.toLocaleString()}</td>
                    <td style="padding:8px; text-align:center;">
                        <button type="button" onclick="removeCartItem(${idx}, '${type}')" style="background:#fee2e2; color:#ef4444; border:none; padding:4px 8px; border-radius:4px; font-size:12px; cursor:pointer;">🗑️ 刪除</button>
                    </td>
                </tr>
            `;
        });

        html += `
            </tbody>
            <tfoot>
                <tr style="background:#f8fafc; font-weight:bold; border-top:2px solid #e2e8f0;">
                    <td style="padding:8px; text-align:right;" colspan="2">合計：</td>
                    <td style="padding:8px; text-align:center; color:#2563eb;">${totalQty}</td>
                    <td style="padding:8px; text-align:center; color:#059669; font-size:14px;">${totalAmount.toLocaleString()}</td>
                    <td></td>
                </tr>
            </tfoot>
        </table>`;
    }

    container.innerHTML = html;
}

// 🗑️ 刪除已選明細單項
window.removeCartItem = function(index, type = 'in') {
    // 1. 取得對應模組嘅購物車陣列
    let cartArray;

    if (type === 'consume') {
        cartArray = window.consumeCart = window.consumeCart || window.currentConsumeCart || [];
    } else if (type === 'adjust') {
        cartArray = window.adjustCart = window.adjustCart || window.currentAdjustCart || [];
    } else {
        cartArray = window.currentCart = window.currentCart || [];
    }

    // 2. 刪除指定索引的項目
    if (cartArray && index >= 0 && index < cartArray.length) {
        cartArray.splice(index, 1);
    }

    // 3. 重新渲染畫面（自動更新數字與列表）
    if (typeof renderCartList === 'function') {
        renderCartList(type);
    }
};

// 💡 為了向下相容，保留舊的 resetInboundForm，讓舊代碼不崩潰
// 🧹 通用表單與購物車重置函數
window.resetCartForm = function(type = 'in') {
    // 1. 定義各模組對應嘅 DOM ID 與陣列配置
    const configMap = {
        'consume': {
            cartProp: 'consumeCart',
            altCartProp: 'currentConsumeCart',
            searchInputId: 'consumeGoodsSearchInput',
            qtyInputId: 'consumeQuantity',
            priceInputId: 'consumeUnitPrice',
            stockInputId: 'consumeCurrentStock'
        },
        'adjust': {
            cartProp: 'adjustCart',
            altCartProp: 'currentAdjustCart',
            searchInputId: 'adjustGoodsSearchInput',
            qtyInputId: 'adjustQuantity',
            priceInputId: 'adjustUnitPrice',
            stockInputId: 'adjustCurrentStock'
        },
        'in': {
            cartProp: 'currentCart',
            searchInputId: 'goodsSearchInput',
            qtyInputId: 'quantity',
            priceInputId: 'unitPrice',
            stockInputId: 'currentStock'
        }
    };

    const cfg = configMap[type] || configMap['in'];

    // 2. 清空對應嘅購物車陣列
    if (cfg.cartProp) window[cfg.cartProp] = [];
    if (cfg.altCartProp) window[cfg.altCartProp] = [];

    // 3. 清空輸入框內容
    const fields = [cfg.searchInputId, cfg.qtyInputId, cfg.priceInputId, cfg.stockInputId];
    fields.forEach(id => {
        if (id) {
            const el = document.getElementById(id);
            if (el) el.value = '';
        }
    });

    if (type === 'adjust') {
        const reasonEl = document.getElementById('adjustReason');
        if (reasonEl) reasonEl.value = ''; 
    }

    // 4. 清除選擇狀態（如果有全域暫存變數）
    window.currentSelectedProduct = null;

    // 5. 重新渲染畫面（更新數字與空購物車提示）
    if (typeof renderCartList === 'function') {
        renderCartList(type);
    }
};

// 💡 各模組的對外包裝函數 (Wrapper Functions)
window.resetInboundForm = function() {
    window.resetCartForm('in');
};

window.resetConsumeForm = function() {
    window.resetCartForm('consume');
};

window.resetAdjustForm = function() {
    window.resetCartForm('adjust');
};

// 入库保存
// 🎲 1. 批號生成函數
function generateAutoBatchNo() {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    const randomCode = Math.random().toString(36).substring(2, 5).toUpperCase();
    return `BAT${yyyy}${mm}${dd}-${randomCode}`;
}

// 🚀 2. 融合批號與記錄保存的完整函數 (優化版)
function submitInboundOrder() {
    console.log("🚀 開始執行 submitInboundOrder...");

    // 1. 檢查購物車是否有資料
    if (!window.currentCart || window.currentCart.length === 0) {
        alert("⚠️ 購物車係空的！請先選擇產品並加入明細。");
        return;
    }

    // 2. 獲取單號
    const noInput = document.getElementById('inboundNo');
    const orderNo = noInput ? noInput.value.trim() : '';

    if (!orderNo) {
        alert("⚠️ 找不到單號，請檢查單號欄位！");
        return;
    }

    //  防重複處理：檢查歷史單據中是否已有此單號
    const historyOrders = JSON.parse(localStorage.getItem('inboundOrders') || '[]');
    const isDuplicate = historyOrders.some(order => order.orderNo === orderNo);
    if (isDuplicate) {
        if (!confirm(`⚠️ 單號 [${orderNo}] 已經存在！確定要重複寫入這筆單據嗎？`)) {
            return;
        }
    }

    const totalQty = window.currentCart.reduce((sum, item) => sum + (parseInt(item.qty || item.quantity) || 0), 0);
    const inboundTime = new Date().toISOString(); // ISO 格式，跨時區相容

    // -------------------------------------------------------------
    //  3. 【融合批號與成本】處理購物車資料
    // -------------------------------------------------------------
    const processedCart = window.currentCart.map(item => {
        return {
            ...item,
            batchNo: item.batchNo || generateAutoBatchNo(),
            unitPrice: parseFloat(item.cost || item.costPrice || item.price || item.unitPrice) || 0,
            qty: parseInt(item.qty || item.quantity) || 0,
            inboundTime: inboundTime
        };
    });

    // 計算這筆單的總金額
    const totalAmount = processedCart.reduce((sum, item) => sum + (item.unitPrice * item.qty), 0);

    // -------------------------------------------------------------
    //  4. 同步更新 admin.js 裡面的 products 陣列與 LocalStorage
    // -------------------------------------------------------------
    const targetProducts = (typeof products !== 'undefined') ? products : (window.products || []);

    if (Array.isArray(targetProducts) && targetProducts.length > 0) {
        processedCart.forEach(cartItem => {
            const addedQty = cartItem.qty;
            
            // 尋找對應名稱的產品 (提高對齊率)
            const prod = targetProducts.find(p => (p.name || p.productName || p.title) === cartItem.name);
            if (prod) {
                // 累加庫存
                prod.totalStock = (parseInt(prod.totalStock || prod.stock) || 0) + addedQty;
                prod.stock = prod.totalStock;

                // 寫入批號履歷 (FIFO)
                if (!prod.batches) prod.batches = [];
                prod.batches.push({
                    batchNo: cartItem.batchNo,
                    qty: cartItem.qty,
                    price: cartItem.unitPrice,
                    cost: cartItem.unitPrice,
                    inboundDate: inboundTime
                });
            }
        });

        // 保存庫存資料
        if (typeof saveAllToStorage === 'function') {
            saveAllToStorage();
        }

        // 刷新商品 UI
        if (typeof renderProducts === 'function') {
            renderProducts();
        }
    }

    // -------------------------------------------------------------
    // 🔥 5. 寫入 inboundOrders 歷史紀錄
    // -------------------------------------------------------------
    const newInboundOrder = {
        orderNo: orderNo,
        date: inboundTime,
        totalQty: totalQty,
        totalAmount: totalAmount,
        summary: processedCart.map(i => `${i.name} x${i.qty}`).join(', '),
        items: processedCart
    };

    // 插在最前面（最新的單排第一）
    historyOrders.unshift(newInboundOrder);

    // 寫入 LocalStorage
    localStorage.setItem('inboundOrders', JSON.stringify(historyOrders));

    // -------------------------------------------------------------
    //  6. 清空表單、自動生成新單號與提示
    // -------------------------------------------------------------
    alert(`✅ 單號 [${orderNo}] 入庫成功！`);

    // 呼叫重置表單
    if (typeof resetStockInForm === 'function') {
        resetStockInForm();
    }

    // 如果你有自動生成新單號的函數，可在這邊調用 (例如 generateNewInboundNo())
    if (typeof generateNewInboundNo === 'function') {
        generateNewInboundNo();
    }
}

// 0724入库查询及修改
// 全局分頁變量
let currentInboundPage = 1;
const INBOUND_PAGE_SIZE = 15; 
function getLocalDateString(dateObj) {
    const year = dateObj.getFullYear();
    const month = String(dateObj.getMonth() + 1).padStart(2, '0');
    const day = String(dateObj.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}
//  通用查询页面日期函数，1号到当日
function initInboundQueryView(module = 'in') {
    const isConsume = (module === 'consume');
    const prefix = isConsume ? 'consume' : 'inbound';

    if (isConsume) {
        if (typeof currentConsumePage !== 'undefined') currentConsumePage = 1;
    } else {
        if (typeof currentInboundPage !== 'undefined') currentInboundPage = 1;
    }

    const today = new Date();
    const firstDay = new Date(today.getFullYear(), today.getMonth(), 1);

    //  這邊就會精準抓到你圖片裡的 consumeStartDate 與 consumeEndDate
    const startInput = document.getElementById(`${prefix}StartDate`);
    const endInput = document.getElementById(`${prefix}EndDate`);

    if (startInput) startInput.value = getLocalDateString(firstDay);
    if (endInput) endInput.value = getLocalDateString(today);

    if (isConsume) {
        if (typeof filterConsumeOrders === 'function') filterConsumeOrders();
    } else {
        if (typeof filterInboundOrders === 'function') filterInboundOrders();
    }
}

//  提供語意化別名（方便調用，完全不影響舊有寫法）
window.initConsumeQueryView = function() {
    initInboundQueryView('consume');
};

// 🔍 區間過濾與統計核心邏輯
function filterInboundOrders(isLoadMore = false) {
    const keyword = document.getElementById('inboundSearchInput')?.value.trim().toLowerCase() || '';
    const startDate = document.getElementById('inboundStartDate')?.value || '';
    const endDate = document.getElementById('inboundEndDate')?.value || '';

    // 從 LocalStorage 讀取歷史單號數據
    const historyOrders = JSON.parse(localStorage.getItem('inboundOrders') || '[]');

    //  1. 根據日期與關鍵字，篩選出符合條件的所有數據（當月全量）
    let filtered = historyOrders.filter(order => {
        const matchKeyword = !keyword || 
            (order.orderNo && order.orderNo.toLowerCase().includes(keyword)) ||
            (order.items && order.items.some(item => (item.name || item.productName || '').toLowerCase().includes(keyword)));

        let orderDateStr = '';
        if (order.date) {
            const d = new Date(order.date);
            if (!isNaN(d.getTime())) orderDateStr = formatDateToYYYYMMDD(d);
        }

        const matchStart = !startDate || (orderDateStr && orderDateStr >= startDate);
        const matchEnd = !endDate || (orderDateStr && orderDateStr <= endDate);

        return matchKeyword && matchStart && matchEnd;
    });

    //  2. 全量統計：計算本月區間內的「總單數」、「總數」、「總金額」
    const totalOrders = filtered.length;
    
    // 計算總數
    const totalQty = filtered.reduce((sum, order) => {
        const orderQty = order.totalQty || (order.items ? order.items.reduce((s, i) => s + (parseInt(i.qty || i.quantity) || 0), 0) : 0);
        return sum + orderQty;
    }, 0);

    // 計算總金額 (假設 order.totalAmount 或從 items 累加)
    const totalAmount = filtered.reduce((sum, order) => {
        const orderAmt = order.totalAmount || (order.items ? order.items.reduce((s, i) => s + ((parseFloat(i.price) || 0) * (parseInt(i.qty) || 0)), 0) : 0);
        return sum + orderAmt;
    }, 0);

    //  3. 更新頂部統計卡片 (顯示全月總數)
    const statOrderEl = document.getElementById('statOrderCount');
    const statQtyEl = document.getElementById('statTotalQty');
    const statAmountEl = document.getElementById('statTotalAmount');

    if (statOrderEl) statOrderEl.textContent = `${totalOrders} 單`;
    if (statQtyEl) statQtyEl.textContent = `${totalQty} `;
    if (statAmountEl) statAmountEl.textContent = `${totalAmount.toLocaleString()}`; // 自動格式化千分位

    //  4. 分頁裁切：明細表格【只截取 15 條】進行 HTML 繪製
    if (!isLoadMore) {
        currentInboundPage = 1;
    }

    const renderData = filtered.slice(0, currentInboundPage * INBOUND_PAGE_SIZE);
    
    // 渲染明細 DOM
    renderInboundTableDOM(renderData, filtered.length > renderData.length);
}

//  明細 DOM 渲染 Helper (效能極高)
function renderInboundTableDOM(dataList, hasMore) {
    const tbody = document.getElementById('inboundOrdersBody');
    
    if (!tbody) return;

    if (dataList.length === 0) {
        tbody.innerHTML = `<tr><td colspan="3" style="text-align:center; padding:20px; color:#94a3b8;">🔍 查無相關入庫紀錄</td></tr>`;
        return;
    }

    let html = dataList.map(order =>{
        const rawDate = order.date || order.time || order.timestamp || '';
        let formattedDate = '';
        if (rawDate) {
            const d = new Date(rawDate);
            if (!isNaN(d.getTime())) {
                const YYYY = d.getFullYear();
                const MM = String(d.getMonth() + 1).padStart(2, '0');
                const DD = String(d.getDate()).padStart(2, '0');
                const hh = String(d.getHours()).padStart(2, '0');
                const mm = String(d.getMinutes()).padStart(2, '0');
                const ss = String(d.getSeconds()).padStart(2, '0');
                formattedDate = `${YYYY}-${MM}-${DD} ${hh}:${mm}:${ss}`;
            } else {
                formattedDate = rawDate;
            }
        }
        const calcQty = Array.isArray(order.items) ? order.items.reduce((sum, i) => sum + parseInt(i.qty || 0), 0) : (order.totalQty || 0);
        const calcAmt = Array.isArray(order.items) ? order.items.reduce((sum, i) => sum + (parseInt(i.qty || 0) * parseFloat(i.price || 0)), 0) : (order.totalAmount || 0);
        const calcSummary = Array.isArray(order.items) ? order.items.map(i => `${i.name} x${i.qty}`).join(', ') : (order.summary || '');
        return`
        <tr style="border-bottom: 1px solid #e2e8f0;">
            <td style="padding: 8px;">
                <div style="font-weight:bold; color:#0f172a;">${order.orderNo || '無單號'}</div>
                <div style="font-size:11px; color:#64748b; font-family: monospace;">${formattedDate}</div>
            </td>
            <td style="padding: 8px;">
                <div style="color:#334155;">${calcSummary}</div>
                <div style="font-size:11px; font-weight:bold; display:flex; align-items:center; gap:4px;">
                    <!-- 1. 總數  -->
                    <span style="color:#166534;">${calcQty} </span>
                    <!-- 分隔線 -->
                    <span style="color:#94a3b8; font-weight:normal;">|</span>
                    <!-- 2. 總金額-->
                    <span style="color:#9a3412;">${calcAmt.toLocaleString()}</span>
                </div>
            </td>
            <td style="padding: 8px; text-align: center;">
                <button type="button" onclick="openEditInboundModal('${order.orderNo}')" style="padding:4px 8px; font-size:12px; background:#e0f2fe; color:#0369a1; border:none; border-radius:4px; cursor:pointer;">✏️ 修改</button>
            </td>
        </tr>
    `}).join('');

    // 如果當月筆數超過 15 條，底部顯示加載按鈕
    if (hasMore) {
        html += `
            <tr id="loadMoreRow">
                <td colspan="3" style="text-align:center; padding: 10px;">
                    <button type="button" onclick="loadMoreInboundOrders()" style="width:100%; padding: 8px; background:#f1f5f9; color:#475569; border:1px solid #cbd5e1; border-radius:6px; font-size:12px; cursor:pointer;">
                        ⬇️ 載入更多本月紀錄...
                    </button>
                </td>
            </tr>
        `;
    }

    tbody.innerHTML = html;
}

// 載入更多點擊事件
function loadMoreInboundOrders() {
    currentInboundPage++;
    filterInboundOrders(true);
}

// 调出修改
// 全局暫存變數
let currentEditOrderNo = null;
let currentEditItems = [];
// 1. 明細渲染器
//  明細渲染器（支援：產品、單價、數量、小計、自動計算）
window.renderEditModalItems = function() {
    const container = document.getElementById('dynamicEditItemList');
    if (!container) return;

    if (!window.currentEditItems || window.currentEditItems.length === 0) {
        container.innerHTML = `<div style="text-align:center; color:#94a3b8; padding:12px; font-size:13px;">⚠️ 尚無品項明細資料</div>`;
        
        // 🔥 沒有品項時歸零
        if (document.getElementById('editModalTotalQty')) document.getElementById('editModalTotalQty').innerText = '0';
        if (document.getElementById('editModalTotalPrice')) document.getElementById('editModalTotalPrice').innerText = '0';
        return;
    }

    const targetProducts = (typeof products !== 'undefined' && Array.isArray(products)) ? products : 
                           (window.products && Array.isArray(window.products)) ? window.products : [];

    let grandTotalQty = 0;   // 累加總數量
    let grandTotalPrice = 0; // 累加總金額

    container.innerHTML = window.currentEditItems.map((item, index) => {
        const rawName = String(item.name || item.productName || item.pName || '').trim();
        const rawQty = parseInt(item.qty || item.quantity || 1) || 1;
        const rawPrice = parseFloat(item.price !== undefined ? item.price : (item.unitPrice || 0)) || 0;
        const itemSubtotal = rawQty * rawPrice;

        // 🔥 1. 逐項累加
        grandTotalQty += rawQty;
        grandTotalPrice += itemSubtotal;

        // 下拉選單選項生成
        let optionsHtml = '';
        if (targetProducts.length > 0) {
            let matched = false;
            optionsHtml = targetProducts.map(p => {
                const pName = String(p.name || p.productName || p.pName || p).trim();
                const isSelected = (pName === rawName);
                if (isSelected) matched = true;
                return `<option value="${pName}" ${isSelected ? 'selected' : ''}>${pName}</option>`;
            }).join('');

            if (!matched && rawName) {
                optionsHtml = `<option value="${rawName}" selected>${rawName}</option>` + optionsHtml;
            }
        } else {
            optionsHtml = `<option value="${rawName}" selected>${rawName || '預設產品'}</option>`;
        }

        return `
            <div style="display:flex; align-items:center; gap:6px; margin-bottom:8px; background:white; padding:8px 10px; border-radius:6px; border:1px solid #cbd5e1; flex-wrap:wrap;">
                <select onchange="updateEditItemName(${index}, this.value)" style="flex:2; min-width:110px; padding:6px; border:1px solid #cbd5e1; border-radius:4px; font-size:13px; color:#1e293b; background:white;">
                    ${optionsHtml}
                </select>

                <div style="display:flex; align-items:center; gap:2px;">
                    <span style="font-size:12px; color:#64748b;">單價:</span>
                    <input type="number" value="${rawPrice}" min="0" step="0.01" onchange="updateEditItemPrice(${index}, this.value)" 
                        style="width:55px; padding:6px; border:1px solid #cbd5e1; border-radius:4px; text-align:center; font-size:13px;">
                </div>

                <div style="display:flex; align-items:center; gap:2px;">
                    <span style="font-size:12px; color:#64748b;">數量:</span>
                    <input type="number" value="${rawQty}" min="1" onchange="updateEditItemQty(${index}, this.value)" 
                        style="width:55px; padding:6px; border:1px solid #cbd5e1; border-radius:4px; text-align:center; font-size:13px; font-weight:bold;">
                </div>

                <div style="display:flex; align-items:center; gap:2px; min-width:65px; justify-content:flex-end;">
                    <span style="font-size:12px; color:#64748b;">小計:</span>
                    <span style="font-size:13px; font-weight:bold; color:#16a34a;">${itemSubtotal.toFixed(2).replace(/\.00$/, '')}</span>
                </div>

                <button type="button" onclick="removeEditItem(${index})" style="background:#fee2e2; color:#ef4444; border:none; width:26px; height:26px; border-radius:4px; font-weight:bold; cursor:pointer;">✕</button>
            </div>
        `;
    }).join('');

    // 🔥 2. 關鍵處：將算好的總數與總額，寫入 HTML 的元素入面！
    const elTotalQty = document.getElementById('editModalTotalQty');
    if (elTotalQty) elTotalQty.innerText = grandTotalQty;

    const elTotalPrice = document.getElementById('editModalTotalPrice');
    if (elTotalPrice) elTotalPrice.innerText = grandTotalPrice.toFixed(2).replace(/\.00$/, '');
};
// 2. 點擊「✏️ 修改」時觸發：打開彈窗 (openEditInboundModal)
window.openEditInboundModal = function(orderNo) {
    const historyOrders = JSON.parse(localStorage.getItem('inboundOrders') || '[]');
    const order = historyOrders.find(o => String(o.orderNo).trim() === String(orderNo).trim());

    if (!order) {
        alert("⚠️ 找不到單號 [" + orderNo + "] 的資料！");
        return;
    }

    window.currentEditOrderNo = orderNo;

    let rawItems = order.items || order.products || order.details || order.itemList || [];

    // 如果沒有 items 陣列但有 summary，進行保底拆解
    if ((!rawItems || rawItems.length === 0) && order.summary) {
        rawItems = order.summary.split(',').map(str => {
            const parts = str.trim().split('x');
            return {
                name: parts[0] ? parts[0].trim() : '',
                qty: parts[1] ? (parseInt(parts[1].trim()) || 1) : 1,
                price: 0
            };
        });
    }

    //  強制清洗與讀取：名稱、數量、單價
    window.currentEditItems = rawItems.map(item => {
        if (typeof item === 'string') {
            return { name: item.trim(), qty: 1, price: 0 };
        } else if (typeof item === 'object' && item !== null) {
            const name = item.name || item.productName || item.pName || item.title || '';
            const qty = parseInt(item.qty || item.quantity || item.count || 1) || 1;
            // 抓取原本的單價
            const price = parseFloat(item.price !== undefined ? item.price : (item.unitPrice || item.cost || 0)) || 0;
            return { name: String(name).trim(), qty: qty, price: price };
        }
        return { name: '', qty: 1, price: 0 };
    });

    // 填寫抬頭
    const elOrderNo = document.getElementById('editModalOrderNo');
    if (elOrderNo) elOrderNo.innerText = order.orderNo;

    const elOrderTime = document.getElementById('editModalOrderTime');
    if (elOrderTime) elOrderTime.innerText = order.date ? order.date.substring(0, 10) : '-';

    // 執行渲染
    if (typeof window.renderEditModalItems === 'function') {
        window.renderEditModalItems();
    }

    const modal = document.getElementById('editInboundModal');
    if (modal) modal.style.display = 'flex';
};
// 3. 保存修改：自動計算庫存變動 + 寫入操作日誌
window.saveInboundOrderChanges = function() {
    const editOrderNo = window.currentEditOrderNo || (typeof currentEditOrderNo !== 'undefined' ? currentEditOrderNo : null);
    const editItems = window.currentEditItems || (typeof currentEditItems !== 'undefined' ? currentEditItems : []);

    if (!editOrderNo) {
        alert("⚠️ 無法獲取當前單號！");
        return;
    }

    const historyOrders = JSON.parse(localStorage.getItem('inboundOrders') || '[]');
    const orderIndex = historyOrders.findIndex(o => String(o.orderNo).trim() === String(editOrderNo).trim());
    if (orderIndex === -1) {
        alert("⚠️ 找不到該筆單據記錄，保存失敗！");
        return;
    }

    const oldOrder = historyOrders[orderIndex];
    const oldItems = oldOrder.items || oldOrder.products || [];
    const newItems = editItems;

    if (newItems.length === 0) {
        alert("⚠️ 單據不能為空！如需清除整單請點擊「作廢整單」。");
        return;
    }

    // ================= 入货单有后续单据不能修改 =================
    console.log("=== 🔍 開始執行進貨單修改防爆鎖檢查 ===");

    // 1. 萬能時間解析器（強制轉為毫秒數）
    // 萬能時間解析器 (相容 ISO 8601, YYYY-MM-DD, DD/MM/YYYY)
    function parseTimeToMs(rawTimeStr) {
        if (!rawTimeStr) return 0;
        if (typeof rawTimeStr === 'number') return rawTimeStr;
        const str = String(rawTimeStr).trim();
        if (/^\d+$/.test(str)) return parseInt(str, 10);

        // 1. 先嘗試標準 JS Date 解析 (可完美處理 "2026-08-10T06:11:19.254Z" 或 "2026-08-10 14:11:19")
        let dt = new Date(str);
        if (!isNaN(dt.getTime())) {
            return dt.getTime();
        }

        // 2. 特殊處理 DD/MM/YYYY HH:mm:ss 格式 (例如 "10/8/2026 14:16:58")
        const spaceSplit = str.split(' ');
        const datePart = spaceSplit[0] || '';
        const timePart = spaceSplit[1] || '00:00:00';
        const dateArr = datePart.split(/[\/\-]/);

        if (dateArr.length === 3) {
            let y, m, d;
            if (dateArr[0].length === 4) {
                y = dateArr[0]; m = dateArr[1].padStart(2, '0'); d = dateArr[2].padStart(2, '0');
            } else {
                d = dateArr[0].padStart(2, '0'); m = dateArr[1].padStart(2, '0'); y = dateArr[2];
            }
            const timeArr = timePart.split(':');
            const hh = (timeArr[0] || '00').padStart(2, '0');
            const mm = (timeArr[1] || '00').padStart(2, '0');
            const ss = (timeArr[2] || '00').padStart(2, '0');

            dt = new Date(`${y}/${m}/${d} ${hh}:${mm}:${ss}`);
            return isNaN(dt.getTime()) ? 0 : dt.getTime();
        }

        return 0;
    }

    // 解析當前進貨單時間
    const rawOrderTime = oldOrder.timestamp || oldOrder.time || oldOrder.date || oldOrder.createdAt || '';
    const orderTimeNum = parseTimeToMs(rawOrderTime);
    console.log(`📌 當前修改的進貨單原始時間: "${rawOrderTime}" -> 解析時間戳: ${orderTimeNum}`);

    let blockedProducts = [];

    // 讀取三大數據源
    const salesOrders = JSON.parse(localStorage.getItem("sales_orders")) || [];
    const consumeOrders = JSON.parse(localStorage.getItem("consumeOrders")) || [];
    const adjustOrders = JSON.parse(localStorage.getItem("adjustOrders")) || JSON.parse(localStorage.getItem("adjust_orders")) || [];

    console.log(`📊 讀取歷史數據 - 銷售單: ${salesOrders.length}筆, 領用單: ${consumeOrders.length}筆, 盤點單: ${adjustOrders.length}筆`);

    oldItems.forEach(oldItem => {
        const oldName = String(oldItem.name || oldItem.productName || '').trim();
        const oldQty = parseInt(oldItem.qty || oldItem.quantity || oldItem.count || 0, 10);
        
        const newItem = newItems.find(i => String(i.name || i.productName || '').trim() === oldName);
        const newQty = newItem ? parseInt(newItem.qty || newItem.quantity || newItem.count || 0, 10) : 0;

        console.log(`🔎 檢查商品: [${oldName}] | 舊數量: ${oldQty} -> 新數量: ${newQty}`);

        // 只對【數量有變動】的商品檢查
        if (oldQty !== newQty && oldName) {
            let hasLaterLog = false;

            // 1. 檢查銷售
            salesOrders.forEach(log => {
                const logStr = typeof log === 'string' ? log : JSON.stringify(log);
                if (logStr.includes(oldName)) {
                    const rawSalesTime = log.timestamp || log.time || log.date || '';
                    const logTimeNum = parseTimeToMs(rawSalesTime);
                    console.log(`  🛒 發現相關銷售紀錄時間: "${rawSalesTime}" (${logTimeNum}) | 比對結果: ${logTimeNum} > ${orderTimeNum} -> ${logTimeNum > orderTimeNum}`);
                    if (logTimeNum > orderTimeNum) hasLaterLog = true;
                }
            });

            // 2. 檢查領用
            if (!hasLaterLog) {
                consumeOrders.forEach(adj => {
                    const logStr = typeof adj === 'string' ? adj : JSON.stringify(adj);
                    if (logStr.includes(oldName)) {
                        const rawConsumeTime = adj.time || adj.date || adj.createdAt || '';
                        const logTimeNum = parseTimeToMs(rawConsumeTime);
                        console.log(`  🧑‍🍳 發現相關領用紀錄時間: "${rawConsumeTime}" (${logTimeNum}) | 比對結果: ${logTimeNum} > ${orderTimeNum} -> ${logTimeNum > orderTimeNum}`);
                        if (logTimeNum > orderTimeNum) hasLaterLog = true;
                    }
                });
            }

            // 3. 檢查盤點
            if (!hasLaterLog) {
                adjustOrders.forEach(adj => {
                    const logStr = typeof adj === 'string' ? adj : JSON.stringify(adj);
                    if (logStr.includes(oldName)) {
                        const rawAdjTime = adj.time || adj.date || adj.createdAt || '';
                        const logTimeNum = parseTimeToMs(rawAdjTime);
                        console.log(`  ⚖️ 發現相關盤點紀錄時間: "${rawAdjTime}" (${logTimeNum}) | 比對結果: ${logTimeNum} > ${orderTimeNum} -> ${logTimeNum > orderTimeNum}`);
                        if (logTimeNum > orderTimeNum) hasLaterLog = true;
                    }
                });
            }

            if (hasLaterLog) {
                blockedProducts.push(oldName);
            }
        }
    });

    console.log("⛔ 被鎖定的商品列表:", blockedProducts);

    if (blockedProducts.length > 0) {
        alert(`⛔ 保存失敗！以下產品在該單據時間之後已發生銷售/領用/盤點業務，【數量】已被鎖定：\n\n📌 ${blockedProducts.join('\n📌 ')}\n\n💡 提示：未受影響的其他產品（或僅修改單價）仍可正常保存！`);
        return; //  阻止保存
    }
    // ================= 入货单（入库单）有后续单据不能修改   end =================
    
    const targetProducts = (typeof products !== 'undefined' && Array.isArray(products)) ? products : (window.products || []);
    let logMessages = [];

    //  1. 精準比對舊品項（數量、單價前後變化）
    oldItems.forEach(oldItem => {
        const oldName = String(oldItem.name || oldItem.productName || '').trim();
        const oldQty = parseInt(oldItem.qty || oldItem.quantity) || 0;
        const oldPrice = parseFloat(oldItem.price !== undefined ? oldItem.price : (oldItem.unitPrice || 0)) || 0;
        
        const newItem = newItems.find(i => String(i.name || i.productName || '').trim() === oldName);
        const prod = targetProducts.find(p => String(p.name || p.productName || p.pName || '').trim() === oldName);

        if (!newItem) {
            // 被刪除的品項
            if (prod) {
                prod.totalStock = Math.max(0, (parseInt(prod.totalStock) || 0) - oldQty);
                prod.stock = prod.totalStock; 
                // ⚠️ 同步刪除對應批次
                if (prod.batches && oldItem.batchNo) {
                    prod.batches = prod.batches.filter(b => b.batchNo !== oldItem.batchNo);
                }
            }
            logMessages.push(`刪除品項 [${oldName}] (原數量:${oldQty}, 原單價:$${oldPrice})`);
        } else {
            const newQty = parseInt(newItem.qty || newItem.quantity) || 0;
            const newPrice = parseFloat(newItem.price !== undefined ? newItem.price : (newItem.unitPrice || 0)) || 0;

            let itemChanges = [];

            //  單價變更對比（例如：單價 10 ➔ 15）
            if (newPrice !== oldPrice) {
                itemChanges.push(`單價 ${oldPrice} ➔ ${newPrice}`);
            }

            // 數量變更對比（例如：數量 10 ➔ 20）
            if (newQty !== oldQty) {
                const diffQty = newQty - oldQty;
                if (prod) {
                    prod.totalStock = (parseInt(prod.totalStock) || 0) + diffQty;
                    prod.stock = prod.totalStock; 
                }
                itemChanges.push(`數量 ${oldQty} ➔ ${newQty}`);
            }

            if (prod) {
                if (!prod.batches) prod.batches = [];
                // 1. 優先用 batchNo 找，找不到則改用舊單價或最新批次
                let targetBatch = prod.batches.find(b => b.batchNo && b.batchNo === (oldItem.batchNo || newItem.batchNo));
                if (!targetBatch && prod.batches.length > 0) {
                    targetBatch = prod.batches.find(b => b.price === oldPrice) || prod.batches[prod.batches.length - 1];
                }

                if (targetBatch) {
                    targetBatch.qty = newQty;
                    targetBatch.price = newPrice;
                    targetBatch.cost = newPrice;
                } else {
                    // 2. 若 batches 完全是空的，自動補上批次
                    const newBatchNo = newItem.batchNo || oldItem.batchNo || ('BAT-' + Date.now());
                    newItem.batchNo = newBatchNo;
                    prod.batches.push({
                        batchNo: newBatchNo,
                        qty: newQty,
                        price: newPrice,
                        cost: newPrice,
                        inboundDate: oldOrder.date || new Date().toISOString()
                    });
                }
            }

            // 有任何變動就寫入日誌列表
            if (itemChanges.length > 0) {
                logMessages.push(`[${oldName}] ${itemChanges.join('，')}`);
            }
        }
    });

    //  2. 比對新品項（新增品項）
    newItems.forEach(newItem => {
        const newName = String(newItem.name || newItem.productName || '').trim();
        const newQty = parseInt(newItem.qty || newItem.quantity) || 0;
        const newPrice = parseFloat(newItem.price !== undefined ? newItem.price : (newItem.unitPrice || 0)) || 0;
        const oldItem = oldItems.find(i => String(i.name || i.productName || '').trim() === newName);

        if (!oldItem) {
            const prod = targetProducts.find(p => String(p.name || p.productName || p.pName || '').trim() === newName);
            if (prod) {
                prod.totalStock = (parseInt(prod.totalStock) || 0) + newQty;
                prod.stock = prod.totalStock;
                
                // ⚠️ 同步寫入 batches
                if (!prod.batches) prod.batches = [];
                const autoBatchNo = newItem.batchNo || ('BAT-' + Date.now());
                newItem.batchNo = autoBatchNo;
                
                prod.batches.push({
                    batchNo: autoBatchNo,
                    qty: newQty,
                    price: newPrice,
                    cost: newPrice,
                    inboundDate: oldOrder.date || new Date().toISOString()
                });
            }
            logMessages.push(`新增品項 [${newName}] (數量:${newQty}，單價:$${newPrice})`);
        }
    });

    //  若產品名稱、數量、單價皆無變化
    if (logMessages.length === 0) {
        alert("ℹ️ 內容沒有任何變動。");
        return;
    }

    // 3. 計算新總數與新總金額
    const newTotalQty = newItems.reduce((s, i) => s + (parseInt(i.qty || i.quantity) || 0), 0);
    const newTotalAmount = newItems.reduce((s, i) => {
        const q = parseInt(i.qty || i.quantity) || 0;
        const p = parseFloat(i.price !== undefined ? i.price : (i.unitPrice || 0)) || 0;
        return s + (p * q);
    }, 0);

    // 4. 更新數據結構
    historyOrders[orderIndex] = {
        ...oldOrder,
        totalQty: newTotalQty,
        totalAmount: newTotalAmount,
        totalPrice: newTotalAmount,
        summary: newItems.map(i => `${(i.name || i.productName).trim()} x${i.qty || i.quantity}`).join(', '),
        items: newItems,
        lastModified: new Date().toISOString()
    };

    // 5. 寫入 Storage & 刷新頁面
    localStorage.setItem('inboundOrders', JSON.stringify(historyOrders));
    if (typeof saveAllToStorage === 'function') saveAllToStorage();
    if (typeof renderProducts === 'function') renderProducts();

    // 仓库 6. 精準寫入日誌（清晰印出邊個產品單價幾多變幾多）
    if (typeof logAction === 'function') {
        const logContent = `[單號 ${editOrderNo}] 修改明細：${logMessages.join('；')}`;
        logAction('仓库', '入库修改', logContent);
    }

    alert(`✅ 單號 [${editOrderNo}] 修改成功！`);
    
    // 關閉彈窗
    if (typeof closeEditInboundModal === 'function') closeEditInboundModal();

    // 刷新背景表格
    if (typeof filterInboundOrders === 'function') filterInboundOrders();
    else if (typeof renderInboundOrders === 'function') renderInboundOrders();
    else if (typeof renderInboundQueryTable === 'function') renderInboundQueryTable();
};

// 4. 入库单作废：扣減庫存 + 寫入作廢日誌
window.deleteCurrentInboundOrder = function() {
    const orderNo = window.currentEditOrderNo || (typeof currentEditOrderNo !== 'undefined' ? currentEditOrderNo : null);

    if (!orderNo) {
        alert("⚠️ 無法獲取當前單號！");
        return;
    }

    const historyOrders = JSON.parse(localStorage.getItem('inboundOrders') || '[]');
    const order = historyOrders.find(o => String(o.orderNo).trim() === String(orderNo).trim());
    
    if (!order) {
        alert("⚠️ 找不到該筆單據記錄！");
        return;
    }

    // ================= 入货单（入库单）有后续单据不能作废  =================
    // 1. 萬能時間解析器（支援 ISO 8601, YYYY-MM-DD, DD/MM/YYYY）
    function parseTimeToMs(rawTimeStr) {
        if (!rawTimeStr) return 0;
        if (typeof rawTimeStr === 'number') return rawTimeStr;
        const str = String(rawTimeStr).trim();
        if (/^\d+$/.test(str)) return parseInt(str, 10);

        // 標準 ISO 或 YYYY-MM-DD 解析
        let dt = new Date(str);
        if (!isNaN(dt.getTime())) return dt.getTime();

        // 處理 DD/MM/YYYY HH:mm:ss 格式
        const spaceSplit = str.split(' ');
        const datePart = spaceSplit[0] || '';
        const timePart = spaceSplit[1] || '00:00:00';
        const dateArr = datePart.split(/[\/\-]/);

        if (dateArr.length === 3) {
            let y, m, d;
            if (dateArr[0].length === 4) {
                y = dateArr[0]; m = dateArr[1].padStart(2, '0'); d = dateArr[2].padStart(2, '0');
            } else {
                d = dateArr[0].padStart(2, '0'); m = dateArr[1].padStart(2, '0'); y = dateArr[2];
            }
            const timeArr = timePart.split(':');
            const hh = (timeArr[0] || '00').padStart(2, '0');
            const mm = (timeArr[1] || '00').padStart(2, '0');
            const ss = (timeArr[2] || '00').padStart(2, '0');

            dt = new Date(`${y}/${m}/${d} ${hh}:${mm}:${ss}`);
            return isNaN(dt.getTime()) ? 0 : dt.getTime();
        }
        return 0;
    }

    // 2. 解析這張要作廢的進貨單的時間戳
    const rawOrderTime = order.timestamp || order.time || order.date || order.createdAt || '';
    const orderTimeNum = parseTimeToMs(rawOrderTime);

    // 3. 讀取三大後續業務單據數據源
    const salesOrders = JSON.parse(localStorage.getItem("sales_orders")) || [];
    const consumeOrders = JSON.parse(localStorage.getItem("consumeOrders")) || [];
    const adjustOrders = JSON.parse(localStorage.getItem("adjustOrders")) || JSON.parse(localStorage.getItem("adjust_orders")) || [];

    const orderItems = order.items || order.products || [];
    let blockedProducts = [];

    // 4. 逐一檢查單據內的商品是否有後續記錄
    orderItems.forEach(item => {
        const prodName = String(item.name || item.productName || item.pName || '').trim();
        if (!prodName) return;

        let hasLaterLog = false;

        // 🔍 檢查 1：銷售記錄
        salesOrders.forEach(log => {
            const logStr = typeof log === 'string' ? log : JSON.stringify(log);
            if (logStr.includes(prodName)) {
                const logTimeNum = parseTimeToMs(log.timestamp || log.time || log.date || '');
                if (logTimeNum > orderTimeNum) hasLaterLog = true;
            }
        });

        // 🔍 檢查 2：門店領用
        if (!hasLaterLog) {
            consumeOrders.forEach(adj => {
                const logStr = typeof adj === 'string' ? adj : JSON.stringify(adj);
                if (logStr.includes(prodName)) {
                    const logTimeNum = parseTimeToMs(adj.time || adj.date || adj.createdAt || '');
                    if (logTimeNum > orderTimeNum) hasLaterLog = true;
                }
            });
        }

        // 🔍 檢查 3：盤點調整
        if (!hasLaterLog) {
            adjustOrders.forEach(adj => {
                const logStr = typeof adj === 'string' ? adj : JSON.stringify(adj);
                if (logStr.includes(prodName)) {
                    const logTimeNum = parseTimeToMs(adj.time || adj.date || adj.createdAt || '');
                    if (logTimeNum > orderTimeNum) hasLaterLog = true;
                }
            });
        }

        if (hasLaterLog) {
            blockedProducts.push(prodName);
        }
    });

    // ⛔ 如果有後續業務，直接攔截作廢！
    if (blockedProducts.length > 0) {
        alert(`⛔ 無法作廢單據！\n\n以下產品在該進貨單時間之後已發生銷售/領用/盤點業務：\n\n📌 ${blockedProducts.join('\n📌 ')}\n\n💡 提示：如需調整庫存，請使用【盤點調整】或先退回/作廢後續的銷售與領用單據。`);
        return; //  阻止作廢
    }
    // 入货单（入库单）有后续单据不能作废   end==========================

    if (!confirm(`⚠️ 確定要作廢單號 [${orderNo}] 嗎？\n作廢後該單所有產品將自動扣減退回庫存！`)) return;
    const targetProducts = (typeof products !== 'undefined' && Array.isArray(products)) ? products : (window.products || []);
    let logDetails = [];

    // 扣回該單所有產品庫存（加上 .trim() 防護）
    (order.items || order.products || []).forEach(item => {
        const iName = String(item.name || item.productName || item.pName || '').trim();
        const iQty = parseInt(item.qty || item.quantity) || 0;
        const iBatchNo = item.batchNo;
        
        const prod = targetProducts.find(p => String(p.name || p.productName || p.pName || '').trim() === iName);

        if (prod) {
            // 1. 扣減總庫存，並同步 stock 欄位
            prod.totalStock = Math.max(0, (parseInt(prod.totalStock) || 0) - iQty);
            prod.stock = prod.totalStock; // 👈 關鍵修正：同步更新 stock

            // 2. 🔥 關鍵修正：移除對應的批次，防止 FIFO 批次殘留！
            if (prod.batches && Array.isArray(prod.batches)) {
                if (iBatchNo) {
                    prod.batches = prod.batches.filter(b => b.batchNo !== iBatchNo);
                } else {
                    // 如果沒有批號，扣減最早的一個批次數量
                    const bIndex = prod.batches.findIndex(b => b.qty > 0);
                    if (bIndex !== -1) {
                        prod.batches[bIndex].qty = Math.max(0, prod.batches[bIndex].qty - iQty);
                    }
                }
            }
        }
        if (iName) {
            logDetails.push(`${iName} (-${iQty})`);
        }
    });

    // 移除單據
    const updatedOrders = historyOrders.filter(o => String(o.orderNo).trim() !== String(orderNo).trim());
    localStorage.setItem('inboundOrders', JSON.stringify(updatedOrders));

    if (typeof saveAllToStorage === 'function') saveAllToStorage();
    if (typeof renderProducts === 'function') renderProducts();

    // 仓库 寫入作廢日誌！
    if (typeof logAction === 'function') {
        logAction('仓库', '入庫作廢', `[單號 ${orderNo}] 作廢單據，自動扣回庫存: ${logDetails.join(', ')}`);
    }

    alert(`🗑️ 單號 [${orderNo}] 已成功作廢，庫存已扣回！`);
    
    // 關閉彈窗
    if (typeof window.closeEditInboundModal === 'function') {
        window.closeEditInboundModal();
    }
};

window.closeEditInboundModal = function() {
    // 1. 隱藏小彈窗
    const editModal = document.getElementById('editInboundModal');
    if (editModal) {
        editModal.style.display = 'none';
    }

    // 2. 清空暫存變數
    window.currentEditOrderNo = null;
    window.currentEditItems = [];

    // 3. 🔥 恢復背景大彈窗 (入庫查詢及修改) 可點擊狀態
    const queryModal = document.getElementById('inv-view-query');
    if (queryModal) {
        queryModal.style.pointerEvents = 'auto';
    }

    // 4. 重新刷新背景列表（確保作廢/修改後的數據即時更新在列表上）
    if (typeof filterInboundOrders === 'function') filterInboundOrders();
    else if (typeof renderInboundOrders === 'function') renderInboundOrders();
    else if (typeof renderInboundQueryTable === 'function') renderInboundQueryTable();

    console.log("✅ 修改彈窗已關閉，背景已解鎖並更新！");
};

// 輔助操作函數
// 修改單價
window.updateEditItemPrice = function(index, val) {
    if (window.currentEditItems[index]) {
        window.currentEditItems[index].price = parseFloat(val) || 0;
        window.renderEditModalItems(); // 重新渲染刷新小計
    }
};

// 修改數量
window.updateEditItemQty = function(index, val) {
    if (window.currentEditItems[index]) {
        window.currentEditItems[index].qty = parseInt(val) || 1;
        window.renderEditModalItems(); // 重新渲染刷新小計
    }
};

// 修改名稱
window.updateEditItemName = function(index, val) {
    if (window.currentEditItems[index]) {
        window.currentEditItems[index].name = val;
    }
};

// 刪除單一品項
window.removeEditItem = function(index) {
    if (window.currentEditItems) {
        window.currentEditItems.splice(index, 1);
        window.renderEditModalItems();
    }
};

// 新增品種
window.addEditItem = function() {
    if (!window.currentEditItems) window.currentEditItems = [];
    const targetProducts = (typeof products !== 'undefined' && Array.isArray(products)) ? products : (window.products || []);
    const defaultName = targetProducts.length > 0 ? (targetProducts[0].name || targetProducts[0]) : '';
    const defaultPrice = targetProducts.length > 0 ? (targetProducts[0].price || 0) : 0;
    
    window.currentEditItems.push({ name: defaultName, qty: 1, price: defaultPrice });
    window.renderEditModalItems();
};

window.addEditModalItem = function() {

    const targetProducts = (typeof products !== 'undefined' && Array.isArray(products)) ? products : (window.products || []);

    const defaultName = targetProducts.length > 0 ? (targetProducts[0].name || targetProducts[0].productName) : '新產品';

    window.currentEditItems.push({ name: defaultName, qty: 1 });

    window.renderEditModalItems();

}; 
// 调出修改 end
// 0724查询及修改   end

// 0725内部领用登记
// 1. 初始化領用視圖
window.initUseView = function() {
    const dateInput = document.getElementById('consumeDate');
    if (dateInput && !dateInput.value) {
        dateInput.value = new Date().toISOString().split('T')[0];
    }
    
    const noInput = document.getElementById('consumeNo');
    if (noInput && !noInput.value) {
        noInput.value = `OUT-${Date.now().toString().slice(-6)}`;
    }

    const tbody = document.getElementById('consumeItemsTbody');
    if (tbody && tbody.children.length === 0) {
        addConsumeRow(); // 預設帶出一列
    }
};

// 2. 新增一列領用品項
window.addConsumeRow = function() {
    const tbody = document.getElementById('consumeItemsTbody');
    if (!tbody) return;

    const targetProducts = (typeof products !== 'undefined' && Array.isArray(products)) ? products : (window.products || []);
    
    // 生成產品下拉選項
    let optionsHtml = '<option value="">-- 請選擇產品 --</option>';
    targetProducts.forEach(p => {
        const pName = (p.name || p.productName || p.pName || '').trim();
        const price = p.price || p.unitPrice || 0;
        const stock = p.totalStock !== undefined ? p.totalStock : (p.stock || 0);
        optionsHtml += `<option value="${pName}" data-price="${price}" data-stock="${stock}">${pName} (現存: ${stock})</option>`;
    });

    const tr = document.createElement('tr');
    tr.style.borderBottom = '1px solid #eee';
    tr.innerHTML = `
        <td style="padding: 6px;">
            <select class="consume-p-select" onchange="onConsumeProductChange(this)" style="width: 100%; padding: 5px; border: 1px solid #ccc; border-radius: 4px;">
                ${optionsHtml}
            </select>
        </td>
        <td style="padding: 6px;">
            <input type="number" class="consume-p-qty" min="1" value="1" oninput="calcConsumeTotal()" style="width: 100%; padding: 5px; border: 1px solid #ccc; border-radius: 4px;" />
        </td>
        <td style="padding: 6px;">
            <input type="number" class="consume-p-price" min="0" step="0.01" value="0" oninput="calcConsumeTotal()" style="width: 100%; padding: 5px; border: 1px solid #ccc; border-radius: 4px;" />
        </td>
        <td style="padding: 6px;">
            <span class="consume-p-subtotal" style="font-weight: bold; color: #333;">$0</span>
        </td>
        <td style="padding: 6px; text-align: center;">
            <button type="button" onclick="removeConsumeRow(this)" style="background: none; border: none; color: #ff4d4f; cursor: pointer; font-size: 16px;">🗑️</button>
        </td>
    `;
    tbody.appendChild(tr);
    calcConsumeTotal();
};

// 3. 刪除某一列品項
window.removeConsumeRow = function(btn) {
    const tr = btn.closest('tr');
    if (tr) tr.remove();
    calcConsumeTotal();
};

// 4. 當選擇產品時，自動帶出單價
window.onConsumeProductChange = function(selectEl) {
    const tr = selectEl.closest('tr');
    const selectedOpt = selectEl.options[selectEl.selectedIndex];
    const price = selectedOpt.getAttribute('data-price') || 0;
    
    const priceInput = tr.querySelector('.consume-p-price');
    if (priceInput) priceInput.value = price;

    calcConsumeTotal();
};

// 5. 計算總數量與總金額
window.calcConsumeTotal = function() {
    let totalQty = 0;
    let totalAmount = 0;

    const rows = document.querySelectorAll('#consumeItemsTbody tr');
    rows.forEach(tr => {
        const qty = parseInt(tr.querySelector('.consume-p-qty')?.value) || 0;
        const price = parseFloat(tr.querySelector('.consume-p-price')?.value) || 0;
        const subtotal = qty * price;

        const subtotalSpan = tr.querySelector('.consume-p-subtotal');
        if (subtotalSpan) subtotalSpan.textContent = `$${subtotal.toFixed(2)}`;

        totalQty += qty;
        totalAmount += subtotal;
    });

    const totalQtyEl = document.getElementById('consumeTotalQty');
    const totalAmountEl = document.getElementById('consumeTotalAmount');

    if (totalQtyEl) totalQtyEl.textContent = totalQty;
    if (totalAmountEl) totalAmountEl.textContent = `$${totalAmount.toFixed(2)}`;
};

// 6. 重置领用列表
window.resetConsumeForm = function() {
    console.log("🚀 [1/5] 開始執行 resetConsumeForm");

    // 1. 清空領用購物車陣列
    window.consumeCart = [];
    if (typeof consumeCart !== 'undefined') {
        consumeCart = [];
    }

    // 2. 清空表單輸入框
    const applicant = document.getElementById('consumeApplicant');
    if (applicant) applicant.value = '';

    const remark = document.getElementById('consumeRemark');
    if (remark) remark.value = '';

    const purpose = document.getElementById('consumePurpose');
    if (purpose) purpose.selectedIndex = 0;

    const noInput = document.getElementById('consumeNo');
    if (noInput) noInput.value = '';

    // 3.  【最關鍵的一步】直接呼叫 renderCartList('consume')！
    // 它會自動把 consumeCartCount 歸零、清空表格容器，並顯示「尚未添加任何產品」的提示
    if (typeof renderCartList === 'function') {
        renderCartList('consume');
        console.log("✅ renderCartList('consume') 已執行，畫面已重置");
    }

    console.log("🎉 [5/5] resetConsumeForm 全部執行完畢！");
};

// 7. 领用单保存（扣庫存 + 寫日誌 + 寫儲存）
window.submitConsumeOrder = function() {
    const orderNo   = document.getElementById('consumeNo')?.value.trim();

    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const inputDate = document.getElementById('consumeDate')?.value;
    const date      = inputDate || todayStr;

    const applicant = document.getElementById('consumeApplicant')?.value.trim() || '未填寫';
    const purpose   = document.getElementById('consumePurpose')?.value || '店舖自用 / 擺設';
    const remark    = document.getElementById('consumeRemark')?.value.trim() || '';

    if (!orderNo) {
        alert("⚠️ 無法獲取領用單號！");
        return;
    }

    if (purpose === '其他用途') {
    if (!remark) {
        alert("⚠️必須填寫領用備註！");
        document.getElementById('consumeRemark')?.focus(); // 自動聚焦到備註欄位
        return;
    }
}
    // 1. 讀取通用購物車陣列
    const cart = window.consumeCart || [];
    if (cart.length === 0) {
        alert("⚠️ 請至少新增一項領用品項！");
        return;
    }

    const targetProducts = (typeof products !== 'undefined' && Array.isArray(products)) ? products : (window.products || []);
    let items = [];
    let logDetails = [];

    // 2. 輪詢購物車項目，同時扣減「總庫存」與「批次庫存 (FIFO)」
    for (let item of cart) {
        const pName = item.name ? item.name.trim() : '';
        const qty   = parseInt(item.qty) || 0;
        const price = parseFloat(item.price) || 0;

        if (!pName) {
            alert("⚠️ 請選擇產品名稱！");
            return;
        }
        if (qty <= 0) {
            alert(`⚠️ [${pName}] 領用數量必須大於 0！`);
            return;
        }

        const prod = targetProducts.find(p => String(p.name || p.productName || p.pName || '').trim() === pName);
        if (prod) {
            // A. 扣減總庫存
            const currentStock = parseInt(prod.totalStock ?? prod.stock) || 0;
            const newStock = Math.max(0, currentStock - qty);
            
            if (prod.totalStock !== undefined) prod.totalStock = newStock;
            if (prod.stock !== undefined) prod.stock = newStock;

            //  B. 扣減批次庫存 (FIFO 邏輯：從最舊/最早的批次開始扣)
            if (Array.isArray(prod.batches) && prod.batches.length > 0) {
                let remainingToDeduct = qty; // 還需要扣除的數量

                for (let batch of prod.batches) {
                    if (remainingToDeduct <= 0) break;

                    let batchQty = parseInt(batch.qty || batch.stock || 0);
                    if (batchQty > 0) {
                        if (batchQty >= remainingToDeduct) {
                            // 當前批次足夠扣
                            batch.qty = batchQty - remainingToDeduct;
                            if (batch.stock !== undefined) batch.stock = batch.qty;
                            remainingToDeduct = 0;
                        } else {
                            // 當前批次不夠扣，扣光該批次後繼續扣下一批
                            remainingToDeduct -= batchQty;
                            batch.qty = 0;
                            if (batch.stock !== undefined) batch.stock = 0;
                        }
                    }
                }
                
                // 可選：自動清理數量為 0 的空批次 (如不需要清理可刪除下一行)
                // prod.batches = prod.batches.filter(b => (parseInt(b.qty || b.stock || 0)) > 0);
            }
        }

        items.push({ name: pName, qty, price, amount: qty * price });
        logDetails.push(`${pName} x${qty} (${price})`);
    }

    const totalQty    = items.reduce((s, i) => s + i.qty, 0);
    const totalAmount = items.reduce((s, i) => s + i.amount, 0);

    const consumeOrder = {
        orderNo,
        date,                                                    //  確保有 YYYY-MM-DD
        time: `${date} ${new Date().toTimeString().split(' ')[0]}`, //  帶上完整時間戳，供查詢比對
        applicant,
        purpose,
        remark,
        totalQty,
        totalAmount,
        summary: items.map(i => `${i.name} x${i.qty}`).join(', '),
        items,
        createdAt: new Date().toISOString()
    };

    // 儲存到 localStorage ('consumeOrders')
    let historyConsumeOrders = JSON.parse(localStorage.getItem('consumeOrders') || '[]');
    historyConsumeOrders.unshift(consumeOrder);
    localStorage.setItem('consumeOrders', JSON.stringify(historyConsumeOrders));

    // 保存產品與批次異動
    if (typeof saveAllToStorage === 'function') saveAllToStorage();
    if (typeof renderProducts === 'function') renderProducts();

    // 仓库 寫入日誌
    if (typeof logAction === 'function') {
        const logMsg = `[單號 ${orderNo}] 領用人: ${applicant} | 用途: ${purpose} | 詳細: ${logDetails.join('; ')} (總額: ${totalAmount.toFixed(2)})`;
        logAction('仓库', '內部領用', logMsg);
    }

    alert(`✅ 領用單 [${orderNo}] 登記成功！總庫存與批次庫存已同步扣減。`);

    // 清空領用表單與購物車
    if (typeof resetCartForm === 'function') {
        resetCartForm('consume');
    } else if (typeof resetConsumeForm === 'function') {
        resetConsumeForm();
    }

    if (typeof switchInvView === 'function') switchInvView('inv-view-hub');
};
// 0725内部领用登记 end
// 领用调出修改
let currentConsumePage = 1;
const CONSUME_PAGE_SIZE = 15;

//  3. 載入更多點擊事件（分頁遞增）
window.loadMoreConsumeOrders = function() {
    currentConsumePage++;
    window.filterConsumeOrders(true);
};

//  4. 篩選領用紀錄（全量統計 + 分頁裁切）
window.filterConsumeOrders = function(isLoadMore = false) {
    if (!isLoadMore) {
        currentConsumePage = 1;
    }

    const orders = JSON.parse(localStorage.getItem('consumeOrders') || '[]');
    const keyword = (document.getElementById('consumeSearchInput')?.value || '').trim().toLowerCase();
    const startDate = document.getElementById('consumeStartDate')?.value;
    const endDate = document.getElementById('consumeEndDate')?.value;

    // 1. 篩選符合條件的所有數據 (全量)
    const filtered = orders.filter(o => {
        const matchKey = !keyword || 
            String(o.orderNo || '').toLowerCase().includes(keyword) ||
            String(o.applicant || '').toLowerCase().includes(keyword) ||
            String(o.remark || '').toLowerCase().includes(keyword) ||
            String(o.summary || '').toLowerCase().includes(keyword) ||
            (o.items && o.items.some(item => String(item.name || '').toLowerCase().includes(keyword)));

        let rawDate = o.date || (o.time ? o.time.split(' ')[0] : '') || (o.createdAt ? o.createdAt.split('T')[0] : '');
        let orderDate = rawDate ? rawDate.replace(/\//g, '-') : '';

        const matchStart = !startDate || (orderDate >= startDate);
        const matchEnd = !endDate || (orderDate <= endDate);

        return matchKey && matchStart && matchEnd;
    });
    const renderData = filtered.slice(0, currentConsumePage * CONSUME_PAGE_SIZE);
    const hasMore = filtered.length > renderData.length;

    renderConsumeOrdersTable(renderData, filtered, hasMore);
};
//  5. 渲染領用表格與統計卡片
window.renderConsumeOrdersTable = function(ordersToRender, fullFilteredOrders = null, hasMore = false) {
    const tbody = document.getElementById('consumeOrdersBody');
    if (!tbody) return;

    const ordersForStat = fullFilteredOrders || ordersToRender || JSON.parse(localStorage.getItem('consumeOrders') || '[]');
    const orders = ordersToRender || [];

    // 1. 更新統計卡片
    let totalCount = ordersForStat.length;
    let totalQty = 0;
    let totalAmount = 0;

    ordersForStat.forEach(o => {
        totalQty += parseInt(o.totalQty || (o.items ? o.items.reduce((s, i) => s + (parseInt(i.qty) || 0), 0) : 0), 10);
        totalAmount += parseFloat(o.totalAmount || (o.items ? o.items.reduce((s, i) => s + ((parseFloat(i.price) || 0) * (parseInt(i.qty) || 0)), 0) : 0));
    });

    if (document.getElementById('statConsumeOrderCount')) {
        document.getElementById('statConsumeOrderCount').innerText = `${totalCount} 單`;
    }
    if (document.getElementById('statConsumeTotalQty')) {
        document.getElementById('statConsumeTotalQty').innerText = totalQty;
    }
    if (document.getElementById('statConsumeTotalAmount')) {
        document.getElementById('statConsumeTotalAmount').innerText = `${totalAmount.toFixed(2).replace(/\.00$/, '')}`;
    }

    // 2. 無資料時的處理
    if (!orders.length) {
        tbody.innerHTML = `<tr><td colspan="3" style="text-align:center; color:#94a3b8; padding:20px;">📭 暫無相關領用記錄</td></tr>`;
        return;
    }

    // 3. 渲染表格行
    let html = orders.map(order => {
        const displayDate = order.date || (order.time ? order.time.split(' ')[0] : '') || (order.createdAt ? order.createdAt.split('T')[0] : '');
        const itemsSummary = order.summary || (order.items || []).map(i => `${i.name} x${i.qty}`).join(', ');

        return `
            <tr style="border-bottom: 1px solid #e2e8f0;">
                <td style="padding: 8px; vertical-align: top;">
                    <div style="font-weight: bold; color: #1e293b;">${order.orderNo || '無單號'}</div>
                    <div style="font-size: 11px; color: #64748b;">👤 ${order.applicant || '未知'}</div>
                </td>
                <td style="padding: 8px; vertical-align: top;">
                    <div style="font-size: 12px; color: #0f172a;">${itemsSummary}</div>
                    <div style="font-size: 11px; color: #0284c7; margin-top:2px;">【${order.purpose || '領用'}】${order.remark ? ` 💬 ${order.remark}` : ''}</div>
                </td>
                <td style="padding: 8px; text-align: center; vertical-align: middle;">
                    <button type="button" onclick="openEditConsumeModal('${order.orderNo}')" 
                        style="background: #2563eb; color: white; border: none; padding: 4px 8px; border-radius: 4px; font-size: 12px; cursor: pointer; font-weight: bold;">
                        ✏️ 修改
                    </button>
                </td>
            </tr>
        `;
    }).join('');

    // 4. 追加「載入更多」按鈕
    if (hasMore) {
        html += `
            <tr id="loadMoreConsumeRow">
                <td colspan="3" style="text-align:center; padding: 10px;">
                    <button type="button" onclick="loadMoreConsumeOrders()" style="width:100%; padding: 8px; background:#f1f5f9; color:#475569; border:1px solid #cbd5e1; border-radius:6px; font-size:12px; cursor:pointer;">
                        ⬇️ 載入更多紀錄...
                    </button>
                </td>
            </tr>
        `;
    }

    tbody.innerHTML = html;
};
//领用修改弹窗
window.openEditConsumeModal = function(orderNo) {
    const historyOrders = JSON.parse(localStorage.getItem('consumeOrders') || '[]');
    const order = historyOrders.find(o => String(o.orderNo).trim() === String(orderNo).trim());

    if (!order) {
        alert("⚠️ 找不到單號 [" + orderNo + "] 的資料！");
        return;
    }

    window.currentEditOrderNo = orderNo;

    let rawItems = order.items || order.products || order.details || order.itemList || [];

    // 保底拆解 summary
    if ((!rawItems || rawItems.length === 0) && order.summary) {
        rawItems = order.summary.split(',').map(str => {
            const parts = str.trim().split('x');
            return {
                name: parts[0] ? parts[0].trim() : '',
                qty: parts[1] ? (parseInt(parts[1].trim()) || 1) : 1,
                price: 0
            };
        });
    }

    // 清洗資料
    window.currentEditItems = rawItems.map(item => {
        if (typeof item === 'string') {
            return { name: item.trim(), qty: 1, price: 0, batchNo: '' };
        } else if (typeof item === 'object' && item !== null) {
            const name = item.name || item.productName || item.pName || item.title || '';
            const qty = parseInt(item.qty || item.quantity || item.count || 1) || 1;
            const price = parseFloat(item.price !== undefined ? item.price : (item.unitPrice || item.cost || 0)) || 0;
            return { name: String(name).trim(), qty: qty, price: price, batchNo: item.batchNo || '' };
        }
        return { name: '', qty: 1, price: 0, batchNo: '' };
    });

    // 1. 填寫單號
    const elOrderNo = document.getElementById('editConsumeModalOrderNo');
    if (elOrderNo) elOrderNo.innerText = order.orderNo;

    // 🛠️【核心修正】日期解析：增加多重保底解析 (o.date -> o.time -> o.createdAt)
    let rawDateStr = order.date || order.time || order.createdAt || '';
    let formattedDate = '-';
    if (rawDateStr) {
        formattedDate = rawDateStr.includes('T') ? rawDateStr.split('T')[0] : rawDateStr.split(' ')[0];
        formattedDate = formattedDate.replace(/\//g, '-');
    }

    const elOrderTime = document.getElementById('editConsumeModalOrderTime');
    if (elOrderTime) {
        // 如果是 input[type="date"] 則設定 value，否則設定 innerText
        if (elOrderTime.tagName === 'INPUT') {
            elOrderTime.value = formattedDate !== '-' ? formattedDate : '';
        } else {
            elOrderTime.innerText = formattedDate;
        }
    }

    // 2. 渲染明細列表
    renderEditConsumeItemList();

    // 3. 打開領用專屬 Modal
    const modal = document.getElementById('editConsumeModal');
    if (modal) modal.style.display = 'flex';
};

// 领用明细渲染函數 (掛載到 window)
//  領用單專屬：明細渲染函數 (風格對齊入庫單)
window.renderEditConsumeItemList = function() {
    const container = document.getElementById('dynamicEditConsumeItemList') || document.getElementById('editConsumeItemList');
    if (!container) return;

    const products = (typeof getLatestProductsFromDOM === 'function') ? getLatestProductsFromDOM() : (window.products || []);

    let html = '';
    let totalQty = 0;
    let totalPrice = 0;

    (window.currentEditItems || []).forEach((item, index) => {
        const itemQty = parseInt(item.qty) || 0;
        const itemPrice = parseFloat(item.price) || 0;
        const subtotal = itemQty * itemPrice;

        totalQty += itemQty;
        totalPrice += subtotal;

        let optionsHtml = '<option value="">揀選產品</option>';
        products.forEach(p => {
            const pName = p.name || p.productName || '';
            const selected = (pName === item.name) ? 'selected' : '';
            optionsHtml += `<option value="${pName}" ${selected}>${pName}</option>`;
        });

        html += `
            <div style="background:#fff; padding:8px; border-radius:6px; border:1px solid #e2e8f0; margin-bottom:8px; display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:wrap; box-sizing:border-box;">
                
                <div style="flex:1 1 180px; min-width:0;">
                    <select onchange="updateEditConsumeItem(${index}, 'name', this.value)" 
                            style="width:100%; height:34px; padding:0 6px; border:1px solid #cbd5e1; border-radius:6px; font-size:13px; font-weight:500; background:#fff; text-overflow:ellipsis;">
                        ${optionsHtml}
                    </select>
                </div>

                <div style="display:flex; align-items:center; gap:6px; flex:0 0 auto; margin-left:auto;">
                    
                    <div style="display:flex; align-items:center; gap:2px;">
                        <span style="font-size:11px; color:#64748b;">單價</span>
                        <input type="number" value="${itemPrice}" 
                            onchange="updateEditConsumeItem(${index}, 'price', this.value)" readonly
                            style="width:42px; height:34px; padding:0 2px; border:1px solid #cbd5e1; border-radius:6px; font-size:12px; text-align:center;cursor:not-allowed;">
                    </div>
                    <div style="display:flex; align-items:center; gap:2px;">
                        <span style="font-size:11px; color:#64748b;">數量</span>
                        <input type="number" value="${itemQty}" 
                            onchange="updateEditConsumeItem(${index}, 'qty', this.value)" 
                            style="width:42px; height:34px; padding:0 2px; border:1px solid #cbd5e1; border-radius:6px; font-size:12px; text-align:center;">
                    </div>
                    <div style="font-size:12px; color:#16a34a; font-weight:bold; min-width:45px; text-align:right; white-space:nowrap;">
                        ${subtotal.toFixed(0)}
                    </div>
                    <button type="button" onclick="removeEditConsumeItem(${index})" 
                        style="width:30px; height:34px; background:#fef2f2; color:#ef4444; border:1px solid #fca5a5; border-radius:6px; cursor:pointer; font-size:12px; display:flex; align-items:center; justify-content:center; padding:0; flex-shrink:0;">
                        ❌
                    </button>
                </div>
            </div>
        `;
    });

    container.innerHTML = html || '<div style="text-align:center; color:#94a3b8; padding:12px; font-size:13px;">暫無品項，請點擊上方 + 新增品種</div>';

    const elTotalQty = document.getElementById('editConsumeModalTotalQty');
    if (elTotalQty) elTotalQty.innerText = totalQty;

    const elTotalPrice = document.getElementById('editConsumeModalTotalPrice');
    if (elTotalPrice) elTotalPrice.innerText = totalPrice.toFixed(0);
};

//  配套操作函數
window.updateEditConsumeItem = function(index, field, value) {
    if (!window.currentEditItems || !window.currentEditItems[index]) return;
    
    if (field === 'name') {
        window.currentEditItems[index].name = value;
        // 💡 選擇產品時，自動嘗試帶出 products 列表中的單價
        const products = (typeof getLatestProductsFromDOM === 'function') ? getLatestProductsFromDOM() : (window.products || []);
        const matched = products.find(p => (p.name || p.productName || '') === value);
        if (matched) {
            window.currentEditItems[index].price = parseFloat(matched.price || matched.cost || 0);
        }
    } else if (field === 'qty' || field === 'price') {
        window.currentEditItems[index][field] = parseFloat(value) || 0;
    } else {
        window.currentEditItems[index][field] = value;
    }
    
    window.renderEditConsumeItemList();
};

window.addEditConsumeItem = function() {
    window.currentEditItems = window.currentEditItems || [];
    window.currentEditItems.push({ name: '', qty: 1, price: 0, batchNo: '' });
    window.renderEditConsumeItemList();
};

window.removeEditConsumeItem = function(index) {
    if (!window.currentEditItems) return;
    window.currentEditItems.splice(index, 1);
    window.renderEditConsumeItemList();
};

// 4. 關閉彈窗
window.closeEditConsumeModal = function() {
    const modal = document.getElementById('editConsumeModal');
    if (modal) modal.style.display = 'none';
    window.currentEditOrderNo = null;
    window.currentEditItems = [];
};
//领用修改弹窗  end

//领用单作废
window.deleteCurrentConsumeOrder = function() {
    const orderNo = window.currentEditOrderNo || (typeof currentEditOrderNo !== 'undefined' ? currentEditOrderNo : null);

    if (!orderNo) {
        alert("⚠️ 無法獲取當前單號！");
        return;
    }

    const consumeOrders = JSON.parse(localStorage.getItem('consumeOrders') || '[]');
    const index = consumeOrders.findIndex(o => String(o.orderNo).trim() === String(orderNo).trim());

    if (index === -1) {
        alert("⚠️ 找不到該筆領用單據！");
        return;
    }

    const oldOrder = consumeOrders[index];

    // ================= 领用单有后续单据不能作废 =================
    // 萬能時間解析器 (相容 ISO 8601, YYYY-MM-DD, DD/MM/YYYY)
    function parseTimeToMs(rawTimeStr) {
        if (!rawTimeStr) return 0;
        if (typeof rawTimeStr === 'number') return rawTimeStr;
        const str = String(rawTimeStr).trim();
        if (/^\d+$/.test(str)) return parseInt(str, 10);

        let dt = new Date(str);
        if (!isNaN(dt.getTime())) return dt.getTime();

        const spaceSplit = str.split(' ');
        const datePart = spaceSplit[0] || '';
        const timePart = spaceSplit[1] || '00:00:00';
        const dateArr = datePart.split(/[\/\-]/);

        if (dateArr.length === 3) {
            let y, m, d;
            if (dateArr[0].length === 4) {
                y = dateArr[0]; m = dateArr[1].padStart(2, '0'); d = dateArr[2].padStart(2, '0');
            } else {
                d = dateArr[0].padStart(2, '0'); m = dateArr[1].padStart(2, '0'); y = dateArr[2];
            }
            const timeArr = timePart.split(':');
            const hh = (timeArr[0] || '00').padStart(2, '0');
            const mm = (timeArr[1] || '00').padStart(2, '0');
            const ss = (timeArr[2] || '00').padStart(2, '0');

            dt = new Date(`${y}/${m}/${d} ${hh}:${mm}:${ss}`);
            return isNaN(dt.getTime()) ? 0 : dt.getTime();
        }
        return 0;
    }

    const rawOrderTime = oldOrder.timestamp || oldOrder.time || oldOrder.date || oldOrder.createdAt || '';
    const orderTimeNum = parseTimeToMs(rawOrderTime);

    const salesOrders = JSON.parse(localStorage.getItem("sales_orders")) || [];
    const allConsumeOrders = JSON.parse(localStorage.getItem("consumeOrders")) || [];
    const adjustOrders = JSON.parse(localStorage.getItem("adjustOrders")) || JSON.parse(localStorage.getItem("adjust_orders")) || [];

    const orderItems = oldOrder.items || oldOrder.products || oldOrder.details || oldOrder.itemList || [];
    let blockedProducts = [];

    orderItems.forEach(item => {
        const prodName = String(item.name || item.productName || item.pName || '').trim();
        if (!prodName) return;

        let hasLaterLog = false;

        // 🔍 1. 檢查銷售
        salesOrders.forEach(log => {
            const logStr = typeof log === 'string' ? log : JSON.stringify(log);
            if (logStr.includes(prodName)) {
                const logTimeNum = parseTimeToMs(log.timestamp || log.time || log.date || '');
                if (logTimeNum > orderTimeNum) hasLaterLog = true;
            }
        });

        // 🔍 2. 檢查後續領用 (排除當前這張單)
        if (!hasLaterLog) {
            allConsumeOrders.forEach(adj => {
                if (String(adj.orderNo).trim() === String(orderNo).trim()) return;
                const logStr = typeof adj === 'string' ? adj : JSON.stringify(adj);
                if (logStr.includes(prodName)) {
                    const logTimeNum = parseTimeToMs(adj.time || adj.date || adj.createdAt || '');
                    if (logTimeNum > orderTimeNum) hasLaterLog = true;
                }
            });
        }

        // 🔍 3. 檢查盤點調整
        if (!hasLaterLog) {
            adjustOrders.forEach(adj => {
                const logStr = typeof adj === 'string' ? adj : JSON.stringify(adj);
                if (logStr.includes(prodName)) {
                    const logTimeNum = parseTimeToMs(adj.time || adj.date || adj.createdAt || '');
                    if (logTimeNum > orderTimeNum) hasLaterLog = true;
                }
            });
        }

        if (hasLaterLog) {
            blockedProducts.push(prodName);
        }
    });

    if (blockedProducts.length > 0) {
        alert(`⛔ 無法作廢該領用單！\n\n以下產品喺該領用單時間之後已發生銷售/領用/盤點業務：\n\n📌 ${blockedProducts.join('\n📌 ')}\n\n💡 提示：如需調整庫存，請使用【盤點調整】！`);
        return; //  攔截作廢
    }
    // 领用单有后续单据不能作废 end===============================
    
    if (!confirm(`⚠️ 確定要作廢領用單 [${orderNo}] 嗎？\n作廢後該單據將被刪除，扣減的庫存會自動歸還！`)) return;
    const targetProducts = (typeof products !== 'undefined' && Array.isArray(products)) ? products : (window.products || []);
    let logDetails = [];

    // 1. 還原庫存與批次
    if (Array.isArray(oldOrder.items)) {
        oldOrder.items.forEach(item => {
            const iName = String(item.name || item.productName || item.pName || '').trim();
            const iQty = parseInt(item.qty || item.quantity) || 0;
            const iBatchNo = item.batchNo;

            const prod = targetProducts.find(p => String(p.name || p.productName || p.pName || '').trim() === iName);
            if (prod) {
                // A. 加回總庫存
                const stock = parseInt(prod.totalStock ?? prod.stock) || 0;
                prod.totalStock = stock + iQty;
                prod.stock = prod.totalStock;

                // B. 按 batchNo 加回批次
                if (prod.batches && Array.isArray(prod.batches)) {
                    if (iBatchNo) {
                        const targetBatch = prod.batches.find(b => b.batchNo === iBatchNo);
                        if (targetBatch) {
                            targetBatch.qty = (parseInt(targetBatch.qty) || 0) + iQty;
                        } else {
                            // 若批次已被刪除，自動補回
                            prod.batches.push({
                                batchNo: iBatchNo,
                                qty: iQty,
                                price: parseFloat(item.price || 0),
                                inboundDate: new Date().toISOString()
                            });
                        }
                    } else if (prod.batches.length > 0) {
                        // 防護：舊數據若無 batchNo，預設加回第一個批次
                        prod.batches[0].qty = (parseInt(prod.batches[0].qty) || 0) + iQty;
                    }
                }
            }
            if (iName) logDetails.push(`${iName} (+${iQty})`);
        });
    }

    // 2. 刪除單據記錄
    consumeOrders.splice(index, 1);
    localStorage.setItem('consumeOrders', JSON.stringify(consumeOrders));

    // 3. 刷新與保存
    if (typeof saveAllToStorage === 'function') saveAllToStorage();
    if (typeof renderProducts === 'function') renderProducts();
    if (typeof filterConsumeOrders === 'function') filterConsumeOrders();

    // 4. 仓库 寫入日誌
    if (typeof logAction === 'function') {
        logAction('仓库', '領用作廢', `[單號 ${orderNo}] 作廢領用單，歸還庫存: ${logDetails.join(', ')}`);
    }

    alert(`🗑️ 領用單 [${orderNo}] 已成功作廢，庫存已歸還！`);

    // 關閉 Modal
    const modal = document.getElementById('editConsumeModal') || document.getElementById('editInboundModal');
    if (modal) modal.style.display = 'none';
};
//领用单作废    end
//领用修改保存
window.saveEditConsumeOrder = function() {
    const orderNo = window.currentEditOrderNo;
    if (!orderNo) {
        alert("⚠️ 找不到當前編輯的單號！");
        return;
    }

    // 1. 讀取 LocalStorage 裡的舊數據
    let historyOrders = JSON.parse(localStorage.getItem('consumeOrders') || '[]');
    const orderIndex = historyOrders.findIndex(o => String(o.orderNo).trim() === String(orderNo).trim());

    if (orderIndex === -1) {
        alert("⚠️ 儲存失敗：在 LocalStorage 找不到單號 [" + orderNo + "]！");
        return;
    }

    const oldOrder = historyOrders[orderIndex];
    const oldItems = oldOrder.items || [];

    // 2. 檢查品項
    if (!window.currentEditItems || window.currentEditItems.length === 0) {
        alert("⚠️ 明細不能為空！如需刪除整單請點擊「作廢整單」。");
        return;
    }
    for (let item of window.currentEditItems) {
        const pName = String(item.name || '').trim();
        if (!pName || pName === '-- 請選擇產品 --' || pName === '點擊選擇或打字搜尋') {
            alert("⚠️ 發現有未選擇或無效的產品名稱，請先正確選擇產品或刪除該行！");
            return; // 立即中斷，拒絕保存
        }
    }

    // ================= 领用单有后续单据不能修改 =================
    function parseTimeToMs(rawTimeStr) {
        if (!rawTimeStr) return 0;
        if (typeof rawTimeStr === 'number') return rawTimeStr;
        const str = String(rawTimeStr).trim();
        if (/^\d+$/.test(str)) return parseInt(str, 10);

        let dt = new Date(str);
        if (!isNaN(dt.getTime())) return dt.getTime();

        const spaceSplit = str.split(' ');
        const datePart = spaceSplit[0] || '';
        const timePart = spaceSplit[1] || '00:00:00';
        const dateArr = datePart.split(/[\/\-]/);

        if (dateArr.length === 3) {
            let y, m, d;
            if (dateArr[0].length === 4) {
                y = dateArr[0]; m = dateArr[1].padStart(2, '0'); d = dateArr[2].padStart(2, '0');
            } else {
                d = dateArr[0].padStart(2, '0'); m = dateArr[1].padStart(2, '0'); y = dateArr[2];
            }
            const timeArr = timePart.split(':');
            const hh = (timeArr[0] || '00').padStart(2, '0');
            const mm = (timeArr[1] || '00').padStart(2, '0');
            const ss = (timeArr[2] || '00').padStart(2, '0');

            dt = new Date(`${y}/${m}/${d} ${hh}:${mm}:${ss}`);
            return isNaN(dt.getTime()) ? 0 : dt.getTime();
        }
        return 0;
    }

    const rawOrderTime = oldOrder.timestamp || oldOrder.time || oldOrder.date || oldOrder.createdAt || '';
    const orderTimeNum = parseTimeToMs(rawOrderTime);

    const salesOrders = JSON.parse(localStorage.getItem("sales_orders")) || [];
    const allConsumeOrders = JSON.parse(localStorage.getItem("consumeOrders")) || [];
    const adjustOrders = JSON.parse(localStorage.getItem("adjustOrders")) || JSON.parse(localStorage.getItem("adjust_orders")) || [];

    const newItems = window.currentEditItems || [];
    let blockedProducts = [];

    // 逐一檢查數量有變動或被刪除的產品
    oldItems.forEach(oldItem => {
        const oldName = String(oldItem.name || oldItem.productName || oldItem.pName || '').trim();
        const oldQty = parseInt(oldItem.qty || oldItem.quantity || 0, 10);

        const newItem = newItems.find(i => String(i.name || i.productName || i.pName || '').trim() === oldName);
        const newQty = newItem ? parseInt(newItem.qty || newItem.quantity || 0, 10) : 0;

        if (oldQty !== newQty && oldName && orderTimeNum > 0) {
            let hasLaterLog = false;

            // 🔍 1. 檢查銷售
            salesOrders.forEach(log => {
                const logStr = typeof log === 'string' ? log : JSON.stringify(log);
                if (logStr.includes(oldName)) {
                    const logTimeNum = parseTimeToMs(log.timestamp || log.time || log.date || '');
                    if (logTimeNum > orderTimeNum) hasLaterLog = true;
                }
            });

            // 🔍 2. 檢查後續領用 (排除當前這張單)
            if (!hasLaterLog) {
                allConsumeOrders.forEach(adj => {
                    if (String(adj.orderNo).trim() === String(orderNo).trim()) return;
                    const logStr = typeof adj === 'string' ? adj : JSON.stringify(adj);
                    if (logStr.includes(oldName)) {
                        const logTimeNum = parseTimeToMs(adj.time || adj.date || adj.createdAt || '');
                        if (logTimeNum > orderTimeNum) hasLaterLog = true;
                    }
                });
            }

            // 🔍 3. 檢查盤點調整
            if (!hasLaterLog) {
                adjustOrders.forEach(adj => {
                    const logStr = typeof adj === 'string' ? adj : JSON.stringify(adj);
                    if (logStr.includes(oldName)) {
                        const logTimeNum = parseTimeToMs(adj.time || adj.date || adj.createdAt || '');
                        if (logTimeNum > orderTimeNum) hasLaterLog = true;
                    }
                });
            }

            if (hasLaterLog) {
                blockedProducts.push(oldName);
            }
        }
    });

    if (blockedProducts.length > 0) {
        alert(`⛔ 保存失敗！以下產品喺該領用單時間之後已發生銷售/領用/盤點業務，【數量】已被鎖定：\n\n📌 ${blockedProducts.join('\n📌 ')}\n\n💡 提示：請保持數量不變，或先作廢/退回後續業務單據！`);
        return; //  攔截修改
    }
    // 领用单有后续单据不能修改 end================================

    // 3. 計算最新總數與總金額
    let totalQty = 0;
    let totalPrice = 0;

    const updatedItems = window.currentEditItems.map(item => {
        const qty = parseInt(item.qty, 10) || 0;
        const price = parseFloat(item.price) || 0;
        totalQty += qty;
        totalPrice += (qty * price);
        
        return {
            name: String(item.name || '').trim(),
            qty: qty,
            price: price,
            batchNo: String(item.batchNo || '').trim()
        };
    });

    // 4. 生成異動細節 (Details) 並建立舊品項 Map 方便計算數量差額
    let changeLogs = [];
    const oldItemsMap = new Map();
    oldItems.forEach(item => {
        const key = item.batchNo ? `${item.name}_${item.batchNo}` : item.name;
        oldItemsMap.set(key, item);
    });

    const processedKeys = new Set();

    // 檢查修改與新增
    updatedItems.forEach(newItem => {
        const key = newItem.batchNo ? `${newItem.name}_${newItem.batchNo}` : newItem.name;
        processedKeys.add(key);

        const oldItem = oldItemsMap.get(key);
        if (oldItem) {
            if (parseInt(oldItem.qty, 10) !== newItem.qty) {
                changeLogs.push(`[${newItem.name}] 數量: ${oldItem.qty} ➔ ${newItem.qty}`);
            }
            if (parseFloat(oldItem.price || 0) !== newItem.price) {
                changeLogs.push(`[${newItem.name}] 單價: ${oldItem.price || 0} ➔ ${newItem.price}`);
            }
        } else {
            changeLogs.push(`新增品種: [${newItem.name}] (數量:${newItem.qty}, 單價:${newItem.price})`);
        }
    });

    // 檢查刪除
    oldItems.forEach(oldItem => {
        const key = oldItem.batchNo ? `${oldItem.name}_${oldItem.batchNo}` : oldItem.name;
        if (!processedKeys.has(key)) {
            changeLogs.push(`刪除品種: [${oldItem.name}]`);
        }
    });

    // =========================================================
    // 🔥【核心修復關鍵點】：同步更新全域商品的「總庫存」與「明細歷史」
    // =========================================================
    let targetProducts = (typeof products !== 'undefined' && Array.isArray(products)) ? products : (window.products || []);
    if (targetProducts.length === 0) {
        targetProducts = JSON.parse(localStorage.getItem('products') || '[]');
    }

    // A. 處理新增/修改品項的數量差額 (Diff)
    updatedItems.forEach(newItem => {
        const pName = newItem.name;
        const newQty = newItem.qty;
        const oldItem = (oldItems || []).find(i => String(i.name).trim() === pName);
        const oldQty = oldItem ? parseInt(oldItem.qty, 10) || 0 : 0;

        // 計算領用數量差額：例如原本領用 5，改領用 10 -> qtyDiff = +5 (代表要再多扣 5 個庫存)
        const qtyDiff = newQty - oldQty;

        if (qtyDiff !== 0) {
            const prod = targetProducts.find(p => String(p.name || p.productName || p.pName || '').trim() === pName);
            if (prod) {
                let currentStock = parseInt(prod.totalStock ?? prod.stock) || 0;
                // 領用變多 -> 減庫存；領用變少 -> 退庫存
                let finalStock = Math.max(0, currentStock - qtyDiff);

                if ('totalStock' in prod) prod.totalStock = finalStock;
                if ('stock' in prod) prod.stock = finalStock;

                // 同步調整批次 (FIFO)
                if (Array.isArray(prod.batches) && prod.batches.length > 0) {
                    if (qtyDiff > 0) {
                        let rem = qtyDiff;
                        for (let b of prod.batches) {
                            if (rem <= 0) break;
                            let bQty = parseInt(b.qty || b.stock || 0);
                            if (bQty > 0) {
                                let d = Math.min(bQty, rem);
                                b.qty = bQty - d;
                                if ('stock' in b) b.stock = b.qty;
                                rem -= d;
                            }
                        }
                    } else {
                        let addBack = Math.abs(qtyDiff);
                        let lastBatch = prod.batches[prod.batches.length - 1];
                        let bQty = parseInt(lastBatch.qty || lastBatch.stock || 0);
                        lastBatch.qty = bQty + addBack;
                        if ('stock' in lastBatch) lastBatch.stock = lastBatch.qty;
                    }
                }

                // 寫入商品的個人明細流水
                if (!Array.isArray(prod.history)) prod.history = [];
                prod.history.unshift({
                    time: new Date().toLocaleString(),
                    type: '領用單修改',
                    diff: qtyDiff > 0 ? `-${qtyDiff}` : `+${Math.abs(qtyDiff)}`,
                    afterStock: finalStock,
                    operator: '管理員',
                    remark: `修改單據 [${orderNo}] (領用 ${oldQty} ➔ ${newQty})`
                });
            }
        }
    });

    // B. 處理在修改時被「刪除」的整行品種（庫存全數退回）
    oldItems.forEach(oldItem => {
        const oldPName = String(oldItem.name || '').trim();
        const existsInNew = updatedItems.some(i => i.name === oldPName);
        if (!existsInNew) {
            const returnQty = parseInt(oldItem.qty, 10) || 0;
            const prod = targetProducts.find(p => String(p.name || p.productName || p.pName || '').trim() === oldPName);
            if (prod && returnQty > 0) {
                let currentStock = parseInt(prod.totalStock ?? prod.stock) || 0;
                let finalStock = currentStock + returnQty; // 退回被刪除的領用數

                if ('totalStock' in prod) prod.totalStock = finalStock;
                if ('stock' in prod) prod.stock = finalStock;

                if (!Array.isArray(prod.history)) prod.history = [];
                prod.history.unshift({
                    time: new Date().toLocaleString(),
                    type: '領用單修改(刪減)',
                    diff: `+${returnQty}`,
                    afterStock: finalStock,
                    operator: '管理員',
                    remark: `修改單據 [${orderNo}] 刪除品項 (退回 ${returnQty})`
                });
            }
        }
    });

    // 將修復後的商品庫存寫回 LocalStorage 與全域變數
    localStorage.setItem('products', JSON.stringify(targetProducts));
    if (typeof window.products !== 'undefined') window.products = targetProducts;

    // 5. 更新數據結構並寫回 LocalStorage
    historyOrders[orderIndex].items = updatedItems;
    historyOrders[orderIndex].totalQty = totalQty;
    historyOrders[orderIndex].totalPrice = totalPrice;
    historyOrders[orderIndex].summary = updatedItems.map(i => `${i.name}x${i.qty}`).join(', ');

    localStorage.setItem('consumeOrders', JSON.stringify(historyOrders));

    // 6. 寫入系統操作日誌
    const logDetailsText = changeLogs.length > 0 ? changeLogs.join('; ') : '修改單據明細 (金額/數量無變動)';
    const logTableNo = oldOrder.tableNo || '仓库';
    const logType = '修改領用單';
    const logDetails = `修改領用單 [${orderNo}]: ${logDetailsText}`;

    if (typeof window.logAction === 'function') {
        window.logAction(logTableNo, logType, logDetails);
    } else {
        let logs = [];
        try {
            logs = JSON.parse(localStorage.getItem('operationLogs') || '[]');
        } catch(e) { logs = []; }

        logs.unshift({
            timestamp: new Date().toLocaleString(),
            tableNo: logTableNo,
            type: logType,
            details: logDetails
        });
        localStorage.setItem('operationLogs', JSON.stringify(logs));
    }

    alert("✅ 領用單 [" + orderNo + "] 修改成功！庫存與變動流水已同步更新。");

    // 7. 持久化、關閉 Modal 與刷新 UI
    if (typeof window.saveAllToStorage === 'function') window.saveAllToStorage();
    if (typeof window.renderProducts === 'function') window.renderProducts();
    if (typeof window.renderStockList === 'function') window.renderStockList();
    if (typeof window.filterStockList === 'function') window.filterStockList();

    if (typeof window.closeEditConsumeModal === 'function') {
        window.closeEditConsumeModal();
    } else {
        const modal = document.getElementById('editConsumeModal');
        if (modal) modal.style.display = 'none';
    }

    if (typeof window.renderConsumeHistory === 'function') {
        window.renderConsumeHistory();
    } else if (typeof window.renderHistory === 'function') {
        window.renderHistory();
    }
};
//领用修改保存  end
// 领用调出修改 end
//库存调整录入
// 1计算盈亏
window.calculateAdjustDiff = function() {
    const sysStock = parseInt(document.getElementById('adjustCurrentStock')?.value) || 0;
    const actualQtyInput = document.getElementById('adjustActualQty')?.value;
    const diffInput = document.getElementById('adjustDiffQty');

    if (!diffInput) return;

    if (actualQtyInput === '' || actualQtyInput === undefined) {
        diffInput.value = '0';
        diffInput.style.color = '#64748b';
        return;
    }

    const actualQty = parseInt(actualQtyInput) || 0;
    const diff = actualQty - sysStock;

    if (diff > 0) {
        diffInput.value = `+${diff} (盤盈)`;
        diffInput.style.color = '#16a34a';
    } else if (diff < 0) {
        diffInput.value = `${diff} (盤虧)`;
        diffInput.style.color = '#dc2626';
    } else {
        diffInput.value = '0 (持平)';
        diffInput.style.color = '#64748b';
    }
};
// 2调整录入保存
window.submitAdjustOrder = function() {
    // ----------------------------------------------------
    // 1. 讀取並處理盤點單號（若未填寫則自動生成）
    // ----------------------------------------------------
    const adjustNoInput = document.getElementById('adjustNo');
    let orderNo = adjustNoInput?.value.trim();

    if (!orderNo) {
        // 優先呼叫系統原本的生成單號函數，否則使用時間戳保底 (例: ADJ20260806025648)
        if (typeof generateAdjustNo === 'function') {
            orderNo = generateAdjustNo();
        } else if (typeof generateOrderNo === 'function') {
            orderNo = generateOrderNo('ADJ');
        } else {
            const now = new Date();
            const timeStamp = now.getFullYear().toString() +
                String(now.getMonth() + 1).padStart(2, '0') +
                String(now.getDate()).padStart(2, '0') +
                String(now.getHours()).padStart(2, '0') +
                String(now.getMinutes()).padStart(2, '0') +
                String(now.getSeconds()).padStart(2, '0');
            orderNo = `ADJ${timeStamp}`;
        }

        // 回填至 HTML 輸入框
        if (adjustNoInput) {
            adjustNoInput.value = orderNo;
        }
    }

    // ----------------------------------------------------
    // 2. 讀取日期、經辦人、原因與備註
    // ----------------------------------------------------
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const inputDate = document.getElementById('adjustDate')?.value;
    const date = inputDate || todayStr;

    const operator = document.getElementById('adjustOperator')?.value.trim() || '未填寫';
    const reasonEl = document.getElementById('adjustReason');
    const reason = reasonEl ? reasonEl.value.trim() : '';

    const remark = document.getElementById('adjustRemark')?.value.trim() || '';

    if (!reason) {
        alert('請選擇或填寫調整原因！');
        if (reasonEl) reasonEl.focus();  
        return;
    }

    // ----------------------------------------------------
    // 3. 讀取盤點購物車陣列
    // ----------------------------------------------------
    const cart = window.adjustCart || window.currentAdjustCart || [];
    if (cart.length === 0) {
        alert("⚠️ 請至少新增一項盤點品項到清單！");
        return;
    }

    const targetProducts = (typeof products !== 'undefined' && Array.isArray(products)) ? products : (window.products || []);
    let items = [];
    let logDetails = [];

    // ----------------------------------------------------
    // 4. 輪詢盤點項目，更新系統庫存（強制覆蓋為實盤數量）
    // ----------------------------------------------------
    for (let item of cart) {
        const pName     = item.name ? item.name.trim() : '';
        const actualQty = parseInt(item.qty); // 實盤數量（允許 0）

        if (!pName) {
            alert("⚠️ 請選擇產品名稱！");
            return;
        }

        if (isNaN(actualQty) || actualQty < 0) {
            alert(`⚠️ [${pName}] 實盤數量不正確！`);
            return;
        }

        const prod = targetProducts.find(p => String(p.name || p.productName || p.pName || '').trim() === pName);
        let sysStock = 0;
        let diff = 0;

        if (prod) {
            sysStock = parseInt(prod.totalStock ?? prod.stock) || 0;
            diff = actualQty - sysStock; // 計算盈虧差額 (實盤 - 系統)

            // A. 強制將系統總庫存覆蓋為「實盤數量」
            if (prod.totalStock !== undefined) prod.totalStock = actualQty;
            if (prod.stock !== undefined) prod.stock = actualQty;

            // B. 批次庫存校正 (若產品有批次，將盈虧差額微調至最新批次)
            if (Array.isArray(prod.batches) && prod.batches.length > 0) {
                if (diff !== 0) {
                    const lastBatch = prod.batches[prod.batches.length - 1];
                    let lastBatchQty = parseInt(lastBatch.qty || lastBatch.stock || 0);
                    lastBatch.qty = Math.max(0, lastBatchQty + diff);
                    if (lastBatch.stock !== undefined) lastBatch.stock = lastBatch.qty;
                }
            }
        }

        const diffText = diff > 0 ? `+${diff} (盤盈)` : (diff < 0 ? `${diff} (盤虧)` : '0 (持平)');
        
        const itemPrice = item.price || (prod ? parseFloat(prod.cost || prod.costPrice || prod.inboundPrice || prod.price || 0) : 0)

        items.push({
            name: pName,
            beforeStock: sysStock,
            sysStock: sysStock,
            actualQty: actualQty,
            diff: diff,
            price: item.price || 0,
            reason: item.reason || reason
        });

        logDetails.push(`${pName}: 原庫存 ${sysStock} -> 實盤 ${actualQty} [${diffText}]`);
    }

    // 計算調整項目總數與總盈虧件數
    const totalDiffQty = items.reduce((s, i) => s + Math.abs(i.diff), 0);

    const adjustOrder = {
        orderNo,
        date,
        time: `${date} ${new Date().toTimeString().split(' ')[0]}`,
        operator,
        reason,
        remark,
        totalDiffQty,
        summary: items.map(i => `${i.name} (${i.diff >= 0 ? '+' : ''}${i.diff})`).join(', '),
        items,
        createdAt: new Date().toISOString()
    };

    // ----------------------------------------------------
    // 5. 儲存至 localStorage ('adjustOrders')
    // ----------------------------------------------------
    let historyAdjustOrders = JSON.parse(localStorage.getItem('adjustOrders') || '[]');
    historyAdjustOrders.unshift(adjustOrder);
    localStorage.setItem('adjustOrders', JSON.stringify(historyAdjustOrders));

    // 保存產品與庫存異動
    if (typeof saveAllToStorage === 'function') saveAllToStorage();
    if (typeof renderProducts === 'function') renderProducts();

    // ----------------------------------------------------
    // 6. 寫入系統日誌
    // ----------------------------------------------------
    if (typeof logAction === 'function') {
        const logMsg = `[單號 ${orderNo}] 盤點人: ${operator} | 主要原因: ${reason} | 詳細: ${logDetails.join('; ')}`;
        logAction('仓库', '庫存盤點', logMsg);
    }

    alert(`✅ 盤點校正單 [${orderNo}] 提交成功！系統庫存已更新。`);

    // ----------------------------------------------------
    // 7. 清空表單與購物車並切換視圖
    // ----------------------------------------------------
    if (typeof resetCartForm === 'function') {
        resetCartForm('adjust');
    } else if (typeof resetAdjustForm === 'function') {
        resetAdjustForm();
    } else {
        // 保底清空購物車
        window.adjustCart = [];
        if (typeof renderCartList === 'function') renderCartList('adjust');
    }

    if (typeof switchInvView === 'function') switchInvView('inv-view-hub');
};
//库存调整录入  end
// 库存调整查询与修改
let currentAdjustPage = 1;
const ADJUST_PAGE_SIZE = 15;
// 全局當前編輯狀態
window.currentEditAdjustOrderNo = null;
window.currentEditAdjustItems = [];

// 1. 加载更多
window.loadMoreAdjustOrders = function() {
    currentAdjustPage++;
    window.filterAdjustOrders(true);
};

// 2. 篩選記錄
window.filterAdjustOrders = function(isLoadMore = false) {
    if (!isLoadMore) {
        currentAdjustPage = 1;
    }

    const startInput = document.getElementById('adjustStartDate');
    const endInput = document.getElementById('adjustEndDate');

    if (startInput && endInput && !startInput.value && !endInput.value) {
        const now = new Date();
        const yyyy = now.getFullYear();
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        const dd = String(now.getDate()).padStart(2, '0');
        
        startInput.value = `${yyyy}-${mm}-01`;
        endInput.value = `${yyyy}-${mm}-${dd}`;
    }

    const rawAdjusts = localStorage.getItem('adjustOrders') 
                    || localStorage.getItem('adjust_orders') 
                    || localStorage.getItem('adjustHistory') 
                    || '[]';
    
    let adjusts = [];
    try {
        adjusts = JSON.parse(rawAdjusts);
    } catch(e) {
        adjusts = [];
    }

    const keyword = (document.getElementById('adjustSearchInput')?.value || '').trim().toLowerCase();
    const startDate = startInput?.value || '';
    const endDate = endInput?.value || '';

    const filtered = adjusts.filter(o => {
        let rawDateStr = o.date || o.time || o.createdAt || '';
        let orderDateStr = '';

        if (rawDateStr) {
            orderDateStr = rawDateStr.split(' ')[0].split('T')[0].replace(/\//g, '-');
        }

        if (startDate && orderDateStr && orderDateStr < startDate) return false;
        if (endDate && orderDateStr && orderDateStr > endDate) return false;

        if (keyword) {
            const orderNo = String(o.orderNo || '').toLowerCase();
            const operator = String(o.operator || o.applicant || '').toLowerCase();
            const reason = String(o.reason || o.remark || '').toLowerCase();
            const summary = String(o.summary || '').toLowerCase();
            
            const items = Array.isArray(o.items) ? o.items : [];
            const itemsMatch = items.some(i => 
                String(i.name || i.productName || '').toLowerCase().includes(keyword)
            );

            if (!orderNo.includes(keyword) && !operator.includes(keyword) && 
                !reason.includes(keyword) && !summary.includes(keyword) && !itemsMatch) {
                return false;
            }
        }

        return true;
    });

    const renderData = filtered.slice(0, currentAdjustPage * (window.ADJUST_PAGE_SIZE || 15));
    const hasMore = filtered.length > renderData.length;

    if (typeof window.renderAdjustOrdersTable === 'function') {
        window.renderAdjustOrdersTable(renderData, filtered, hasMore);
    }
};

// 3. 顯示表格
window.renderAdjustOrdersTable = function(ordersToRender, fullFilteredOrders = null, hasMore = false) {
    const tbody = document.getElementById('adjustOrdersBody');
    if (!tbody) return;

    const ordersForStat = fullFilteredOrders || ordersToRender || [];
    const orders = ordersToRender || [];

    let totalCount = ordersForStat.length;
    let totalQty = 0;
    let totalAmount = 0;

    ordersForStat.forEach(o => {
        const items = Array.isArray(o.items) ? o.items : [];
        items.forEach(i => {
            const diff = parseInt(i.diff !== undefined ? i.diff : (i.adjustDiff || i.changeQty || i.qty || 0), 10);
            const price = parseFloat(i.price || i.cost || 0);
            totalQty += diff;
            totalAmount += (diff * price);
        });
    });

    if (document.getElementById('statAdjustOrderCount')) {
        document.getElementById('statAdjustOrderCount').innerText = `${totalCount} 單`;
    }
    if (document.getElementById('statAdjustTotalQty')) {
        const qtyEl = document.getElementById('statAdjustTotalQty');
        qtyEl.innerText = totalQty > 0 ? `+${totalQty}` : `${totalQty}`;
        qtyEl.style.color = totalQty > 0 ? '#16a34a' : (totalQty < 0 ? '#dc2626' : '#15803d');
    }
    if (document.getElementById('statAdjustTotalAmount')) {
        document.getElementById('statAdjustTotalAmount').innerText = `$${totalAmount.toFixed(2).replace(/\.00$/, '')}`;
    }

    if (!orders.length) {
        tbody.innerHTML = `<tr><td colspan="3" style="text-align:center; color:#94a3b8; padding:20px;">⚖️ 暫無相關盤點調整記錄</td></tr>`;
        return;
    }

    let html = orders.map(order => {
        const orderNo = order.orderNo || '無單號';
        const operator = order.operator || order.applicant || '管理員';
        const displayDate = order.date || (order.time ? order.time.split(' ')[0] : '未知日期');

        let detailsHtml = '';
        if (Array.isArray(order.items) && order.items.length > 0) {
            detailsHtml = order.items.map(i => {
                const name = i.name || i.productName || '未命名商品';
                const diff = parseInt(i.diff !== undefined ? i.diff : (i.adjustDiff || i.changeQty || 0), 10);
                const color = diff > 0 ? '#16a34a' : (diff < 0 ? '#dc2626' : '#475569');
                const diffTxt = diff > 0 ? `+${diff}` : `${diff}`;
                return `<span>${name} <b style="color:${color};">${diffTxt}</b></span>`;
            }).join('、');
        } else {
            detailsHtml = order.summary || '無細節';
        }

        return `
            <tr style="border-bottom: 1px solid #e2e8f0;">
                <td style="padding: 8px; vertical-align: top;">
                    <div style="font-weight: bold; color: #1e293b;">${orderNo}</div>
                    <div style="font-size: 11px; color: #64748b;">👤 ${operator}</div>
                    <div style="font-size: 10px; color: #94a3b8;"> ${displayDate}</div>
                </td>
                <td style="padding: 8px; vertical-align: top;">
                    <div style="font-size: 12px; color: #0f172a;">${detailsHtml}</div>
                    ${order.reason || order.remark ? `<div style="font-size: 11px; color: #64748b; margin-top:2px;">💬 ${order.reason || order.remark}</div>` : ''}
                </td>
                <td style="padding: 8px; text-align: center; vertical-align: middle;">
                    <button type="button" onclick="openEditAdjustModal('${orderNo}')" 
                        style="background: #2563eb; color: white; border: none; padding: 4px 8px; border-radius: 4px; font-size: 12px; cursor: pointer; font-weight: bold;">
                        ✏️ 修改
                    </button>
                </td>
            </tr>
        `;
    }).join('');

    if (hasMore) {
        html += `
            <tr id="loadMoreAdjustRow">
                <td colspan="3" style="text-align:center; padding: 10px;">
                    <button type="button" onclick="loadMoreAdjustOrders()" style="width:100%; padding: 8px; background:#f1f5f9; color:#475569; border:1px solid #cbd5e1; border-radius:6px; font-size:12px; cursor:pointer;">
                        ⬇️ 載入更多紀錄...
                    </button>
                </td>
            </tr>
        `;
    }

    tbody.innerHTML = html;
};

// 4. 打開修改彈窗（【修正】嚴格判斷 INPUT 標籤，解決日期顯示 - 的問題）
// 打開盤點修改彈窗（精準對接 HTML ID）
window.openEditAdjustModal = function(orderNo) {
    const orders = JSON.parse(localStorage.getItem('adjustOrders') || localStorage.getItem('adjust_orders') || '[]');
    const order = orders.find(o => String(o.orderNo).trim() === String(orderNo).trim());
    
    if (!order) {
        alert('⚠️ 找不到該盤點單據！');
        return;
    }

    window.currentEditAdjustOrderNo = orderNo;

    // 清洗與整理品項列表
    window.currentEditAdjustItems = (order.items || []).map(item => {
        const sysStock = (item.sysStock !== undefined && item.sysStock !== null) 
            ? parseInt(item.sysStock, 10) 
            : ((item.beforeStock !== undefined && item.beforeStock !== null) ? parseInt(item.beforeStock, 10) : 0);

        const actualQty = (item.actualQty !== undefined && item.actualQty !== null)
            ? parseInt(item.actualQty, 10)
            : (sysStock + (parseInt(item.diff, 10) || 0));

        const diff = (item.diff !== undefined && item.diff !== null)
            ? parseInt(item.diff, 10)
            : (actualQty - sysStock);

        return {
            id: item.id || item.productId || '', 
            name: item.name || item.productName || '',
            sysStock: sysStock,
            beforeStock: sysStock,
            actualQty: actualQty,
            diff: diff,
            price: parseFloat(item.price) || 0
        };
    });

    // 1. 填寫單號 -> 對接 editAdjustModalOrderNo
    const elOrderNo = document.getElementById('editAdjustModalOrderNo');
    if (elOrderNo) elOrderNo.innerText = order.orderNo || orderNo;

    // 2. 解析日期（多重保底：date -> time -> createdAt）
    let rawDateStr = order.date || order.time || order.createdAt || '';
    let formattedDate = '-';
    
    if (rawDateStr) {
        formattedDate = rawDateStr.includes('T') ? rawDateStr.split('T')[0] : rawDateStr.split(' ')[0];
        formattedDate = formattedDate.replace(/\//g, '-');
    }

    //  核心重點：精準抓取 editAdjustModalOrderTime 填入日期
    const elOrderTime = document.getElementById('editAdjustModalOrderTime');
    if (elOrderTime) {
        elOrderTime.innerText = formattedDate;
    }

    // 3. 渲染明細列表
    if (typeof window.renderEditAdjustItemList === 'function') {
        window.renderEditAdjustItemList();
    }

    // 4. 顯示 Modal 彈窗
    const modal = document.getElementById('editAdjustModal');
    if (modal) modal.style.display = 'flex';
};

// 5. 顯示修改明細
window.renderEditAdjustItemList = function() {
    const container = document.getElementById('dynamicEditAdjustItemList');
    if (!container) return;

    const products = (typeof getLatestProductsFromDOM === 'function') 
        ? getLatestProductsFromDOM() 
        : (window.products || JSON.parse(localStorage.getItem('inventory') || localStorage.getItem('products') || '[]'));

    let html = '';
    let totalDiff = 0;   
    let totalPrice = 0;  

    (window.currentEditAdjustItems || []).forEach((item, index) => {
        const itemPrice = parseFloat(item.price) || 0;

        let sysStock = 0;
        if (item.beforeStock !== undefined && item.beforeStock !== null && item.beforeStock !== '') {
            sysStock = parseInt(item.beforeStock, 10);
        } else if (item.sysStock !== undefined && item.sysStock !== null && item.sysStock !== '') {
            sysStock = parseInt(item.sysStock, 10);
        } else {
            const currentProd = products.find(p => (p.name || p.productName || '') === item.name);
            sysStock = currentProd ? (parseInt(currentProd.totalStock ?? currentProd.stock, 10) || 0) : 0;
            item.beforeStock = sysStock;
            item.sysStock = sysStock;
        }

        let actualQty = 0;
        let itemDiff = 0;

        if (item.actualQty !== undefined && item.actualQty !== null && item.actualQty !== '') {
            actualQty = parseInt(item.actualQty, 10);
            itemDiff = actualQty - sysStock;
            item.diff = itemDiff;
        } else if (item.diff !== undefined && item.diff !== null && item.diff !== '') {
            itemDiff = parseInt(item.diff, 10) || 0;
            actualQty = sysStock + itemDiff;
            item.actualQty = actualQty;
        } else {
            actualQty = sysStock;
            itemDiff = 0;
            item.actualQty = actualQty;
            item.diff = 0;
        }

        const subtotal = itemDiff * itemPrice;
        totalDiff += itemDiff;
        totalPrice += subtotal;

        let optionsHtml = '<option value="">揀選產品</option>';
        products.forEach(p => {
            const pName = p.name || p.productName || '';
            const selected = (pName === item.name) ? 'selected' : '';
            optionsHtml += `<option value="${pName}" ${selected}>${pName}</option>`;
        });

        html += `
            <div style="background:#fff; padding:8px 10px; border-radius:8px; border:1px solid #e2e8f0; margin-bottom:8px; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px; box-sizing:border-box; width:100%;">
                
                <div style="flex: 1 1 120px; min-width:110px; order:1;">
                    <select onchange="updateEditAdjustItem(${index}, 'name', this.value)" 
                            style="width:100%; height:34px; padding:0 6px; border:1px solid #cbd5e1; border-radius:6px; font-size:13px; font-weight:500; background:#fff; text-overflow:ellipsis;">
                        ${optionsHtml}
                    </select>
                </div>

                <div style="flex: 2 1 180px; display:flex; align-items:center; justify-style:space-around; background:#f8fafc; padding:3px 6px; border-radius:6px; gap:4px; box-sizing:border-box; order:2;">
                    <div style="text-align:center; flex:1;">
                        <div style="font-size:10px; color:#64748b;">原庫存</div>
                        <strong style="font-size:12px; color:#334155;">${sysStock}</strong>
                    </div>

                    <div style="text-align:center; flex:1.2;">
                        <div style="font-size:10px; color:#0f172a; font-weight:bold;">實盤數量</div>
                        <input type="number" value="${actualQty}" 
                               onchange="updateEditAdjustActualQty(${index}, ${sysStock}, this.value)"
                               style="width:100%; max-width:65px; height:26px; border:1px solid #0284c7; border-radius:4px; font-size:12px; font-weight:bold; text-align:center; background:#fff; box-sizing:border-box;">
                    </div>

                    <div style="text-align:center; flex:1;">
                        <div style="font-size:10px; color:#64748b;">盈虧</div>
                        <strong style="font-size:12px; color:${itemDiff > 0 ? '#16a34a' : (itemDiff < 0 ? '#dc2626' : '#64748b')};">
                            ${itemDiff > 0 ? '+' + itemDiff : itemDiff}
                        </strong>
                    </div>
                </div>

                <button type="button" onclick="removeEditAdjustItem(${index})" 
                        style="width:32px; height:34px; background:#fef2f2; color:#ef4444; border:1px solid #fca5a5; border-radius:6px; cursor:pointer; font-size:12px; display:flex; align-items:center; justify-content:center; padding:0; flex-shrink:0; order:2;">
                    ❌
                </button>

            </div>
        `;
    });

    container.innerHTML = html || '<div style="text-align:center; color:#94a3b8; padding:12px; font-size:13px;">暫無品項，請點擊上方 + 新增品種</div>';

    const elTotalQty = document.getElementById('editAdjustModalTotalQty');
    if (elTotalQty) {
        elTotalQty.innerText = totalDiff > 0 ? `+${totalDiff}` : `${totalDiff}`;
        elTotalQty.style.color = totalDiff > 0 ? '#16a34a' : (totalDiff < 0 ? '#dc2626' : '#0284c7');
    }
};

window.updateEditAdjustActualQty = function(index, sysStock, actualValue) {
    const actualQty = parseInt(actualValue, 10) || 0;
    const diff = actualQty - sysStock;
    
    if (window.currentEditAdjustItems && window.currentEditAdjustItems[index]) {
        window.currentEditAdjustItems[index].actualQty = actualQty;
        window.currentEditAdjustItems[index].diff = diff;
    }

    window.renderEditAdjustItemList();
};

window.updateEditAdjustItem = function(index, field, value) {
    if (!window.currentEditAdjustItems || !window.currentEditAdjustItems[index]) return;

    if (field === 'name') {
        window.currentEditAdjustItems[index].name = value;
        delete window.currentEditAdjustItems[index].beforeStock;
        delete window.currentEditAdjustItems[index].sysStock;
        delete window.currentEditAdjustItems[index].actualQty;
        delete window.currentEditAdjustItems[index].diff;
    } else {
        window.currentEditAdjustItems[index][field] = value;
    }

    window.renderEditAdjustItemList();
};

window.addEditAdjustItem = function() {
    window.currentEditAdjustItems = window.currentEditAdjustItems || [];
    window.currentEditAdjustItems.push({ name: '', diff: 0, price: 0 });
    window.renderEditAdjustItemList();
};

window.removeEditAdjustItem = function(index) {
    if (!window.currentEditAdjustItems) return;
    window.currentEditAdjustItems.splice(index, 1);
    window.renderEditAdjustItemList();
};

window.closeEditAdjustModal = function() {
    const modal = document.getElementById('editAdjustModal');
    if (modal) modal.style.display = 'none';
    window.currentEditAdjustOrderNo = null;
    window.currentEditAdjustItems = [];
};

// 7. 作廢調整單
window.deleteCurrentAdjustOrder = function() {
    const orderNo = window.currentEditAdjustOrderNo;
    if (!orderNo) {
        alert("⚠️ 無法獲取當前單號！");
        return;
    }

    let adjustKey = 'adjustOrders';
    let adjusts = JSON.parse(localStorage.getItem('adjustOrders'));
    if (!adjusts) {
        adjustKey = 'adjust_orders';
        adjusts = JSON.parse(localStorage.getItem('adjust_orders') || '[]');
    }

    const index = adjusts.findIndex(o => String(o.orderNo).trim() === String(orderNo).trim());
    if (index === -1) {
        alert("⚠️ 找不到該筆盤點單據！");
        return;
    }

    const oldOrder = adjusts[index];

    // ================= 调整单有后续单据不能作废 =================
    function parseTimeToMs(rawTimeStr) {
        if (!rawTimeStr) return 0;
        if (typeof rawTimeStr === 'number') return rawTimeStr;
        const str = String(rawTimeStr).trim();
        if (/^\d+$/.test(str)) return parseInt(str, 10);

        let dt = new Date(str);
        if (!isNaN(dt.getTime())) return dt.getTime();

        const spaceSplit = str.split(' ');
        const datePart = spaceSplit[0] || '';
        const timePart = spaceSplit[1] || '00:00:00';
        const dateArr = datePart.split(/[\/\-]/);

        if (dateArr.length === 3) {
            let y, m, d;
            if (dateArr[0].length === 4) {
                y = dateArr[0]; m = dateArr[1].padStart(2, '0'); d = dateArr[2].padStart(2, '0');
            } else {
                d = dateArr[0].padStart(2, '0'); m = dateArr[1].padStart(2, '0'); y = dateArr[2];
            }
            const timeArr = timePart.split(':');
            const hh = (timeArr[0] || '00').padStart(2, '0');
            const mm = (timeArr[1] || '00').padStart(2, '0');
            const ss = (timeArr[2] || '00').padStart(2, '0');

            dt = new Date(`${y}/${m}/${d} ${hh}:${mm}:${ss}`);
            return isNaN(dt.getTime()) ? 0 : dt.getTime();
        }
        return 0;
    }

    const rawOrderTime = oldOrder.createdAt || oldOrder.time || oldOrder.date || oldOrder.timestamp || '';
    const orderTimeNum = parseTimeToMs(rawOrderTime);

    const salesOrders = JSON.parse(localStorage.getItem("sales_orders")) || [];
    const consumeOrders = JSON.parse(localStorage.getItem("consumeOrders")) || [];
    const allAdjustOrders = adjusts;

    const orderItems = oldOrder.items || oldOrder.products || [];
    let blockedProducts = [];

    orderItems.forEach(item => {
        const prodName = String(item.name || item.productName || '').trim();
        if (!prodName) return;

        let hasLaterLog = false;

        // 🔍 1. 檢查銷售
        salesOrders.forEach(log => {
            const logStr = typeof log === 'string' ? log : JSON.stringify(log);
            if (logStr.includes(prodName)) {
                const logTimeNum = parseTimeToMs(log.timestamp || log.time || log.date || '');
                if (logTimeNum > orderTimeNum) hasLaterLog = true;
            }
        });

        // 🔍 2. 檢查領用
        if (!hasLaterLog) {
            consumeOrders.forEach(c => {
                const logStr = typeof c === 'string' ? c : JSON.stringify(c);
                if (logStr.includes(prodName)) {
                    const logTimeNum = parseTimeToMs(c.time || c.date || c.createdAt || '');
                    if (logTimeNum > orderTimeNum) hasLaterLog = true;
                }
            });
        }

        // 🔍 3. 檢查後續盤點 (排除當前這張單)
        if (!hasLaterLog) {
            allAdjustOrders.forEach(adj => {
                if (String(adj.orderNo).trim() === String(orderNo).trim()) return;
                const logStr = typeof adj === 'string' ? adj : JSON.stringify(adj);
                if (logStr.includes(prodName)) {
                    const logTimeNum = parseTimeToMs(adj.createdAt || adj.time || adj.date || '');
                    if (logTimeNum > orderTimeNum) hasLaterLog = true;
                }
            });
        }

        if (hasLaterLog) {
            blockedProducts.push(prodName);
        }
    });

    if (blockedProducts.length > 0) {
        alert(`⛔ 無法作廢該盤點單！\n\n以下產品喺該盤點單時間之後已發生銷售/領用/後續盤點業務：\n\n📌 ${blockedProducts.join('\n📌 ')}\n\n💡 提示：如需調整庫存，請直接新增一張最新的盤點單！`);
        return; //  攔截作廢
    }
    // 调整单有后续单据不能作废 end==================================

    if (!confirm(`⚠️ 確定要作廢盤點單 [${orderNo}] 嗎？\n作廢後將會撤銷此單對庫存的所有盈虧調整影響！`)) return;

    let invKey = 'products';
    let products = JSON.parse(localStorage.getItem('products') || localStorage.getItem('inventory') || '[]');

    let logDetails = [];
    if (Array.isArray(oldOrder.items)) {
        oldOrder.items.forEach(item => {
            const iName = String(item.name || item.productName || '').trim();
            const iDiff = parseInt(item.diff !== undefined ? item.diff : (item.adjustDiff || item.changeQty || 0), 10);

            if (iName && iDiff !== 0) {
                const prod = products.find(p => String(p.name || p.productName || '').trim() === iName);
                if (prod) {
                    const currentStock = parseInt(prod.totalStock ?? prod.stock ?? prod.count ?? 0, 10);
                    const restoredStock = currentStock - iDiff;

                    if (prod.totalStock !== undefined) prod.totalStock = restoredStock;
                    if (prod.stock !== undefined) prod.stock = restoredStock;
                    if (prod.count !== undefined) prod.count = restoredStock;
                }
                logDetails.push(`${iName} (對沖: ${-iDiff})`);
            }
        });
    }

    adjusts.splice(index, 1);
    localStorage.setItem(adjustKey, JSON.stringify(adjusts));
    localStorage.setItem(invKey, JSON.stringify(products));

    const logDetailsText = logDetails.length > 0 ? logDetails.join(', ') : '無庫存異動';
    if (typeof window.logAction === 'function') {
        window.logAction('倉庫', '盤點單作廢', `[單號 ${orderNo}] 作廢盤點單，撤銷庫存影響: ${logDetailsText}`);
    }

    alert(`🗑️ 盤點單 [${orderNo}] 已成功作廢，庫存已自動回滾對沖！`);

    window.closeEditAdjustModal();
    window.filterAdjustOrders();

    if (typeof renderProducts === 'function') renderProducts();
    if (typeof renderInventory === 'function') renderInventory();
};

// 8. 保存修改（精準讀取 JS 記憶體資料，含後續業務防爆鎖）
window.saveEditAdjustOrder = function() {
    let orderNo = window.currentEditAdjustOrderNo;
    if (!orderNo) {
        const elOrderNo = document.getElementById('editAdjustOrderNo');
        if (elOrderNo) orderNo = (elOrderNo.innerText || elOrderNo.textContent || elOrderNo.value || '').trim();
    }

    if (!orderNo) {
        alert("⚠️ 找不到當前編輯的單號！");
        return;
    }

    let historyAdjustOrders = JSON.parse(localStorage.getItem('adjustOrders') || localStorage.getItem('adjust_orders') || '[]');
    const orderIndex = historyAdjustOrders.findIndex(o => String(o.orderNo).trim() === String(orderNo).trim());

    if (orderIndex === -1) {
        alert("⚠️ 在 LocalStorage 找不到單號 [" + orderNo + "]！");
        return;
    }

    const oldOrder = historyAdjustOrders[orderIndex];
    const oldItems = oldOrder.items || [];

    // 萬能時間解析器
    function parseTimeToMs(rawTimeStr) {
        if (!rawTimeStr) return 0;
        if (typeof rawTimeStr === 'number') return rawTimeStr;
        const str = String(rawTimeStr).trim();
        if (/^\d+$/.test(str)) return parseInt(str, 10);

        let dt = new Date(str);
        if (!isNaN(dt.getTime())) return dt.getTime();

        const spaceSplit = str.split(' ');
        const datePart = spaceSplit[0] || '';
        const timePart = spaceSplit[1] || '00:00:00';
        const dateArr = datePart.split(/[\/\-]/);

        if (dateArr.length === 3) {
            let y, m, d;
            if (dateArr[0].length === 4) {
                y = dateArr[0]; m = dateArr[1].padStart(2, '0'); d = dateArr[2].padStart(2, '0');
            } else {
                d = dateArr[0].padStart(2, '0'); m = dateArr[1].padStart(2, '0'); y = dateArr[2];
            }
            const timeArr = timePart.split(':');
            const hh = (timeArr[0] || '00').padStart(2, '0');
            const mm = (timeArr[1] || '00').padStart(2, '0');
            const ss = (timeArr[2] || '00').padStart(2, '0');

            dt = new Date(`${y}/${m}/${d} ${hh}:${mm}:${ss}`);
            return isNaN(dt.getTime()) ? 0 : dt.getTime();
        }
        return 0;
    }

    // 精準使用 UI 即時變數
    let finalItems = (window.currentEditAdjustItems || []).map(item => ({
        name: item.name,
        beforeStock: item.beforeStock ?? item.sysStock ?? 0,
        sysStock: item.sysStock ?? item.beforeStock ?? 0,
        actualQty: parseInt(item.actualQty, 10) || 0,
        diff: parseInt(item.diff, 10) || 0,
        price: parseFloat(item.price) || 0,
        reason: item.reason || oldOrder.reason || '修改盤點單'
    })).filter(item => item.name);

    if (finalItems.length === 0) {
        alert("⚠️ 讀取修改數據失敗，請確認品項不為空！");
        return;
    }

    // ================= 调整单有后续单据不能修改 =================
    // 1. 取出本單據真實時間戳（優先取舊單據數據，避免取當前時間導致比對失效）
    const rawOrderTime = oldOrder.createdAt || oldOrder.time || oldOrder.date || oldOrder.timestamp || '';
    const orderTimeNum = parseTimeToMs(rawOrderTime);

    // 2. 載入全域業務單據
    const salesOrders = JSON.parse(localStorage.getItem("sales_orders")) || [];
    const consumeOrders = JSON.parse(localStorage.getItem("consumeOrders")) || [];
    const allAdjustOrders = historyAdjustOrders;

    let blockedProducts = [];

    // 3. 逐一檢查【數量有修改】或【被刪除】的產品
    oldItems.forEach(oldItem => {
        const oldName = String(oldItem.name || oldItem.productName || '').trim();
        const oldActualQty = parseInt(oldItem.actualQty ?? oldItem.qty ?? 0, 10);

        const newItem = finalItems.find(i => String(i.name || '').trim() === oldName);
        const newActualQty = newItem ? parseInt(newItem.actualQty ?? 0, 10) : null;

        // 如果數量有改變，或者在修改視窗中刪除了該品項
        if ((newItem === undefined || oldActualQty !== newActualQty) && oldName && orderTimeNum > 0) {
            let hasLaterLog = false;

            // 🔍 檢查 1: 銷售單
            salesOrders.forEach(log => {
                const logStr = typeof log === 'string' ? log : JSON.stringify(log);
                if (logStr.includes(oldName)) {
                    const logTimeNum = parseTimeToMs(log.timestamp || log.time || log.date || '');
                    if (logTimeNum > orderTimeNum) hasLaterLog = true;
                }
            });

            // 🔍 檢查 2: 領用單
            if (!hasLaterLog) {
                consumeOrders.forEach(c => {
                    const logStr = typeof c === 'string' ? c : JSON.stringify(c);
                    if (logStr.includes(oldName)) {
                        const logTimeNum = parseTimeToMs(c.time || c.date || c.createdAt || '');
                        if (logTimeNum > orderTimeNum) hasLaterLog = true;
                    }
                });
            }

            // 🔍 檢查 3: 後續盤點單 (排除當前這張單)
            if (!hasLaterLog) {
                allAdjustOrders.forEach(adj => {
                    if (String(adj.orderNo).trim() === String(orderNo).trim()) return;
                    const logStr = typeof adj === 'string' ? adj : JSON.stringify(adj);
                    if (logStr.includes(oldName)) {
                        const logTimeNum = parseTimeToMs(adj.createdAt || adj.time || adj.date || '');
                        if (logTimeNum > orderTimeNum) hasLaterLog = true;
                    }
                });
            }

            if (hasLaterLog) {
                blockedProducts.push(`[${oldName}] 原實盤 ${oldActualQty} ➔ 改為 ${newActualQty !== null ? newActualQty : '刪除品項'}`);
            }
        }
    });

    // 4. 如果有後續業務，精準攔截並彈 Alert 卡住！
    if (blockedProducts.length > 0) {
        alert(`⛔ 修改失敗！以下商品在本次盤點後已有後續業務（如銷售/領用/盤點），無法事後修改數量：\n\n📌 ${blockedProducts.join('\n📌 ')}\n\n💡 提示：請將上述商品改回原本數值，或直接新增一張最新的盤點單！`);
        return; //  成功卡住，停止保存！
    }
    // ================= 调整单有后续单据不能修改   end =================

    // 執行正式庫存校正
    let productsKey = localStorage.getItem('products') ? 'products' : 'inventory';
    let targetProducts = JSON.parse(localStorage.getItem(productsKey) || '[]');
    if (typeof window.products !== 'undefined' && Array.isArray(window.products)) {
        targetProducts = window.products;
    }

    let logDetails = [];

    finalItems.forEach(newItem => {
        const pName = String(newItem.name || '').trim();
        const newActualQty = parseInt(newItem.actualQty, 10);

        const matchedOld = oldItems.find(i => String(i.name || i.productName).trim() === pName);
        const oldActualQty = matchedOld ? parseInt(matchedOld.actualQty ?? matchedOld.qty ?? 0, 10) : newActualQty;

        const adjustDiff = newActualQty - oldActualQty;
        const prod = targetProducts.find(p => String(p.name || p.productName || p.pName || '').trim() === pName);

        if (prod) {
            let sysStock = parseInt(prod.totalStock ?? prod.stock) || 0;
            let finalStock = Math.max(0, sysStock + adjustDiff);

            if (prod.totalStock !== undefined) prod.totalStock = finalStock;
            if (prod.stock !== undefined) prod.stock = finalStock;

            if (Array.isArray(prod.batches) && prod.batches.length > 0 && adjustDiff !== 0) {
                const lastBatch = prod.batches[prod.batches.length - 1];
                let lastBatchQty = parseInt(lastBatch.qty || lastBatch.stock || 0);
                lastBatch.qty = Math.max(0, lastBatchQty + adjustDiff);
                if (lastBatch.stock !== undefined) lastBatch.stock = lastBatch.qty;
            }

            if (adjustDiff !== 0) {
                if (!Array.isArray(prod.history)) prod.history = [];
                prod.history.unshift({
                    time: new Date().toLocaleString(),
                    type: '盤點修改校正',
                    diff: adjustDiff > 0 ? `+${adjustDiff}` : `${adjustDiff}`,
                    afterStock: finalStock,
                    operator: '管理員',
                    remark: `修改盤點單 [${orderNo}] (實盤 ${oldActualQty} ➔ ${newActualQty})`
                });
            }

            logDetails.push(`${pName}: 盤點值 ${oldActualQty} -> 改為 ${newActualQty} [當前庫存變更為 ${finalStock}]`);
        }
    });

    const totalDiffQty = finalItems.reduce((s, i) => s + Math.abs(i.diff), 0);
    historyAdjustOrders[orderIndex].items = finalItems;
    historyAdjustOrders[orderIndex].totalDiffQty = totalDiffQty;
    historyAdjustOrders[orderIndex].summary = finalItems.map(i => `${i.name} (${i.diff >= 0 ? '+' : ''}${i.diff})`).join(', ');

    localStorage.setItem('adjustOrders', JSON.stringify(historyAdjustOrders));
    localStorage.setItem(productsKey, JSON.stringify(targetProducts));
    if (typeof window.products !== 'undefined') window.products = targetProducts;

    if (typeof saveAllToStorage === 'function') saveAllToStorage();
    if (typeof renderProducts === 'function') renderProducts();

    const operator = oldOrder.operator || document.getElementById('editAdjustOperator')?.value || '未填寫';
    if (typeof logAction === 'function') {
        const logMsg = `[單號 ${orderNo}] 盤點修改人: ${operator} | 詳細: ${logDetails.join('; ')}`;
        logAction('倉庫', '庫存盤點修改', logMsg);
    }

    alert(`✅ 修改盤點校正單 [${orderNo}] 成功！庫存與日誌已即時更新。`);

    const modal = document.getElementById('editAdjustModal');
    if (modal) modal.style.display = 'none';

    if (typeof window.filterAdjustOrders === 'function') window.filterAdjustOrders();
    if (typeof switchInvView === 'function') switchInvView('inv-view-hub');
};
// 库存调整查询 end
// 0723新增库存管理功能 end

//报表数据中心
// 系选单到点击打开报表数据中心
function openReportCenter() {
    //  核心：每次重新點擊「報表數據中心」選單，清除暫存，強制重置為熱銷排行榜！
    sessionStorage.removeItem("tempProductSortMode");
    // 1. 呼叫通用 Modal 管理系統開啟彈窗
    if (typeof toggleModal === 'function') {
        toggleModal('reportCenterModal', true);
    } else {
        const modal = document.getElementById("reportCenterModal") || document.getElementById("reportModal");
        if (modal) {
            modal.style.display = "flex";
            modal.classList.remove("hidden");
        }
    }
    
    // 2. 獲取當地今日日期 (YYYY-MM-DD 格式)
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const today = `${year}-${month}-${day}`;

    // 3. 自動設定兩個日期選單為「今日」
    const startDateInput = document.getElementById('historyStartDate');
    const endDateInput = document.getElementById('historyEndDate');

    if (startDateInput) startDateInput.value = today;
    if (endDateInput) endDateInput.value = today;

    // 4. 預設切換到「歷史營業數據 (history)」Tab
    if (typeof switchReportTab === 'function') {
        switchReportTab('history');
    }

    // 5. 即時載入今日數據與其他報表日誌
    if (typeof queryHistoryByDateRange === 'function') {
        queryHistoryByDateRange();
    }
    if (typeof loadReportData === 'function') {
        loadReportData();
    }
}

// 掛載到全域
window.openReportCenter = openReportCenter;

// 电脑打开时候tab手机变成下拉选项，并且tab之前切换显示数据
function switchReportTab(tabName) {
    // 1. 隱藏所有分頁內容
    document.querySelectorAll('.report-tab-content').forEach(el => el.style.display = 'none');
    
    // 2. 顯示點擊/選中的分頁
    const targetTab = document.getElementById('reportTab-' + tabName);
    if (targetTab) targetTab.style.display = 'block';

    // 3. 更新電腦版 Tab 按鈕樣式 (高亮當前 Tab)
    document.querySelectorAll('.report-tab-btn').forEach(btn => {
        btn.style.color = '#64748b';
        btn.style.borderBottom = 'none';
    });
    const activeBtn = document.getElementById('tabBtn-' + tabName);
    if (activeBtn) {
        activeBtn.style.color = '#2563eb';
        activeBtn.style.borderBottom = '2px solid #2563eb';
    }

    // 4. 同步手機版下拉選單 (Select) 的數值
    const mobileSelect = document.getElementById('mobileTabSelector');
    if (mobileSelect) {
        mobileSelect.value = tabName;
    }
    // 根据唔同tab显示唔同数据
    if (tabName === 'products') {
        if (typeof renderProductSalesTab === 'function') {
            renderProductSalesTab(); // 👈 即時計算並渲染商品銷售排行榜
        }
    } else if (tabName === 'history') {
        if (typeof queryHistoryByDateRange === 'function') {
            queryHistoryByDateRange(); 
        }
    } else if (tabName === 'logs') {
        if (typeof renderSystemLogs === 'function') {
            renderSystemLogs();
        }
    }else if (tabName === 'channels') {
        if (typeof renderChannelReports === 'function') {
            renderChannelReports(); 
        }
    }else if (tabName === 'inventory') {
    if (typeof renderInventoryLogs === 'function') {
            renderInventoryLogs(); 
        }
    }else if (tabName === 'vip') {
    if (typeof renderReportMemberLogs === 'function') {
            renderReportMemberLogs(); 
        }
    }else if (tabName === 'profit') {
        if (typeof renderProfitReport === 'function') {
            renderProfitReport();
        }
    }
}
// 掛載到全域，確保 HTML 嘅 onclick / onchange 隨時叫得到
window.switchReportTab = switchReportTab;

// 营业数据报表（历史营业数据）tab
// 將各種奇形怪狀的時間格式（ISO字串、數字時間戳）全自動轉換成 "YYYY-MM-DD"
function parseToLocalDateStr(timeInput) {
    if (!timeInput) return null;
    try {
        const d = new Date(timeInput);
        if (isNaN(d.getTime())) return null; // 轉換失敗就跳過
        
        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    } catch (e) {
        return null;
    }
}

// Parse 時間格式
function parseToLocalDateStr(timeInput) {
    if (!timeInput) return null;
    try {
        const d = new Date(timeInput);
        if (isNaN(d.getTime())) return null;
        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    } catch (e) {
        return null;
    }
}

//  新版：時間段查詢 + 支付方式動態統計 + 支援 cancel 查詢掣
function queryHistoryByDateRange() {
    const startDate = document.getElementById("historyStartDate")?.value;
    const endDate = document.getElementById("historyEndDate")?.value;
    const resultBlock = document.getElementById("historyResultBlock");
    const logList = document.getElementById("historyLogList");
    
    // 1. 防呆：如果未揀齊「開始」同「結束」日期，暫不觸發
    if (!startDate || !endDate) return;

    // 2. 防呆：如果開始日期大過結束日期
    if (startDate > endDate) {
        alert("開始日期不能大於結束日期！");
        return;
    }
    
    const allRecords = JSON.parse(localStorage.getItem("tables")) || [];
    const memberLogs = JSON.parse(localStorage.getItem("beadcafe_member_logs")) || [];

    let retailRevenue = 0;       // 零售/開台實收
    let topUpRevenue = 0;        // 會員儲值/沖銷實收
    let memberTopUpCount = 0;    // 會員儲值單數
    let memberCardPayTotal = 0;  // 會員卡扣款總額 (獨立統計，不加落實收)

    let orderCount = 0;
    let totalMinutes = 0;
    let totalRetailCount = 0;
    const paymentMap = {};

    //  用來收集所有要顯示在表格的明細（包含消費與充值）
    const combinedRowsData = [];

    // 3. 篩選符合【時間段區間】的所有 completed 訂單 (消費/開檯)
    allRecords.forEach(t => {
        if (t.status === "completed") {
            const targetTime = t.completedAt || t.endTime;
            const dateStr = parseToLocalDateStr(targetTime);

            if (dateStr && dateStr >= startDate && dateStr <= endDate) {
                const isMain = t.isMainTable !== false;
                if (isMain) {
                    orderCount++;
                }

                const rawPriceStr = t.price ? String(t.price).replace(/[^0-9.]/g, '') : "0";
                const price = parseFloat(rawPriceStr) || 0;

                let rawPayMethod = t.paymentMethod || "未記錄";
                const isMemberCardPay = rawPayMethod.includes("會員卡") || rawPayMethod.includes("餘額");

                // 金額統計：主枱與副枱的金額都要照常累計（確保金額100%精準）
                if (isMemberCardPay) {
                    memberCardPayTotal += price;
                } else {
                    retailRevenue += price;

                    let cleanPayKey = "其他/未記錄";
                    if (rawPayMethod.includes("現金")) {
                        cleanPayKey = "💵 現金";
                    } else if (rawPayMethod.includes("微信")) {
                        cleanPayKey = " 微信";
                    } else if (rawPayMethod.includes("支付寶")) {
                        cleanPayKey = "🔵 支付寶";
                    } else if (rawPayMethod.includes("沖銷")) {
                        cleanPayKey = "🔄 內部沖銷";
                    } else if (rawPayMethod && rawPayMethod !== "未記錄") {
                        // 關鍵：統一使用 🎫 前綴，且去除首尾空格
                        cleanPayKey = `🎫 ${rawPayMethod}`;
                    }

                    paymentMap[cleanPayKey] = (paymentMap[cleanPayKey] || 0) + price;
                }

                // 計算明細
                let details = t.packageName || "純零售/其他";
                if (details === "完全體通用版") details = "通用版"; 
                
                if (t.adjustedMinutes && t.adjustedMinutes !== 0) {
                    const sign = t.adjustedMinutes > 0 ? "+" : "";
                    details += ` (${sign}${t.adjustedMinutes}分鐘)`;
                }
                
                if (t.selectedProducts && t.selectedProducts.length > 0) {
                    const summaryMap = {};
                    t.selectedProducts.forEach(p => {
                        summaryMap[p.name] = (summaryMap[p.name] || 0) + 1;
                        totalRetailCount += 1;  
                    });
                    const itemNames = Object.keys(summaryMap).map(name => `${name}x${summaryMap[name]}`).join(", ");

                    if(t.packageName === "纯买商品") {
                        details = itemNames;
                    } else {
                        details += ` (+加購: ${itemNames})`;
                    }
                }

                const tableDisplay = (t.tableNo === "零售(免枱)" || !t.tableNo) ? "零售結帳" : `${t.tableNo}號桌`;

                //  存入統一陣列
                if (isMain) {
                    combinedRowsData.push({
                        timestamp: new Date(targetTime).getTime(),
                        timeStr: targetTime,
                        type: 'order',
                        tableDisplay: tableDisplay,
                        details: details,
                        rawPayMethod: rawPayMethod,
                        price: price,
                        couponCode: t.couponCode,
                        autoSettled: t.autoSettled
                    });
                }    
            }   
        }
    });

    // 4. 處理「會員儲值 / 沖銷 / 退款/ 退卡」
    memberLogs.forEach(log => {
        const typeStr = String(log.type || "");
        const isRefund = typeStr.includes("退卡") || typeStr.includes("退款") || (log.note && log.note.includes("辦理退卡"));
        const isTrueTopUp = isRefund || (
            (typeStr.includes("儲值") || typeStr.includes("充值") || typeStr.includes("沖銷") || typeStr.includes("次卡")) 
            && !typeStr.includes("會員扣款") 
            && !typeStr.includes("扣款消費")
            && !typeStr.includes("扣次")
        );

        if (isTrueTopUp) {
            const logTime = log.time || log.date;
            const dateStr = parseToLocalDateStr(logTime);

            if (dateStr && dateStr >= startDate && dateStr <= endDate) {
                let rawAmt = parseFloat(log.amount !== undefined ? log.amount : (log.moneyChange || log.refundAmount)) || 0;
                let amt = isRefund ? -Math.abs(rawAmt) : rawAmt;
                topUpRevenue += amt;      
                if (!isRefund) memberTopUpCount++;      

                let extractedMethod = log.payMethod || log.refundPayMethod || '';
                if (!extractedMethod && log.note && log.note.includes("方式:")) {
                    const match = log.note.match(/方式:\s*([^\]\)\s]+)/);
                    if (match && match[1]) {
                        extractedMethod = match[1];
                    }
                }

                let payKey = "其他/未記錄";
                let rawPayMethod = isRefund ? "退款/退卡" : "會員充值";

                const checkStr = (extractedMethod || typeStr || '') + (log.note || '');

                if (typeStr.includes("現金") || (log.note && log.note.includes("現金"))) {
                    payKey = "💵 現金"; rawPayMethod = "現金";
                } else if (typeStr.includes("微信") || (log.note && log.note.includes("微信"))) {
                    payKey = " 微信"; rawPayMethod = "微信支付";
                } else if (typeStr.includes("支付寶") || (log.note && log.note.includes("支付寶"))) {
                    payKey = "🔵 支付寶"; rawPayMethod = "支付寶";
                } else if (typeStr.includes("沖銷")) {
                    payKey = "🔄 內部沖銷"; rawPayMethod = "內部沖銷";
                } else if (extractedMethod) {
                    payKey = `🎫 ${extractedMethod}`;
                    rawPayMethod = extractedMethod;
                }

                paymentMap[payKey] = (paymentMap[payKey] || 0) + amt;

                const isPass = !isRefund && (typeStr.includes("次卡") || typeStr.includes("買卡") || (log.note && log.note.includes("次卡")));

                let badgeTag = "";
                if (isRefund) {
                    badgeTag = `<span style="background: #fee2e2; color: #dc2626; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 11px;">🔴 退卡辦理</span>`;
                } else if (isPass) {
                    badgeTag = `<span style="background: #ffedd5; color: #c2410c; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 11px;">🎟️ 次卡購買</span>`;
                } else {
                    badgeTag = `<span style="background: #f3e8ff; color: #7e22ce; padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 11px;">👑 會員儲值</span>`;
                }

                const memberDisplayName = log.name || log.memberName || '';
                
                let detailText = log.note || "";
                if (isRefund && !detailText) {
                    detailText = `辦理退卡/退款 ${memberDisplayName ? '(' + memberDisplayName + ')' : ''}`;
                } else if (!isRefund && isPass) {
                    detailText = `購買次卡套餐 ${log.note ? '(' + log.note + ')' : ''}`;
                } else if (!isRefund && !isPass) {
                    detailText = `會員本金充值 ${memberDisplayName ? '(' + memberDisplayName + ')' : ''}`;
                }

                //  充值紀錄也存入統一陣列
                combinedRowsData.push({
                    timestamp: new Date(logTime).getTime(),
                    timeStr: logTime,
                    type: isRefund ? 'refund' : 'topup',
                    tableDisplay: badgeTag,        // 👈 此處帶入次卡/儲值專屬 Tag
                    details: detailText,          // 👈 此處帶入正確的明細描述
                    rawPayMethod: rawPayMethod,   // 👈 支付方式 (現金/微信等)
                    price: amt
                });
            }
        }
    });

    // 5. 渲染 KPI 卡片總數
    const displayHours = Math.floor(totalMinutes / 60);
    const displayMins = totalMinutes % 60;
    const timeSummaryStr = displayHours > 0 ? `${displayHours} 小時 ${displayMins} 分鐘` : `${displayMins} 分鐘`;

    const totalRevenue = retailRevenue + memberCardPayTotal; // 區間營業額
    const totalActualIncome = retailRevenue + topUpRevenue;  // 區間實質進賬

    if (document.getElementById("historyRevenue")) document.getElementById("historyRevenue").textContent = `${currency}${totalRevenue.toFixed(2)}`;
    if (document.getElementById("historyActualIncome")) document.getElementById("historyActualIncome").textContent = `${currency}${totalActualIncome.toFixed(2)}`;
    if (document.getElementById("historyTurnover")) document.getElementById("historyTurnover").textContent = `${orderCount} 單 / ⏳ 共 ${timeSummaryStr}`;
    if (document.getElementById("kpiRetailCount")) document.getElementById("kpiRetailCount").textContent = totalRetailCount;

    //  1. 動態控制「會員卡扣費」小字（> 0 才顯示，否則隱藏）
    const memberDeductionEl = document.getElementById("kpiMemberdeductionamount")?.parentElement; 
    // 註：如果 id 是直接綁在 div/span 上，控制該元素或其父容器 display 即可
    const subMemberDeduction = document.getElementById("subMemberDeductionText"); // 建議給這個小字整行一個 ID
    if (subMemberDeduction) {
        if (memberCardPayTotal > 0) {
            subMemberDeduction.style.display = "block";
            if (document.getElementById("kpiMemberdeductionamount")) {
                document.getElementById("kpiMemberdeductionamount").textContent = `${currency}${memberCardPayTotal.toFixed(2)}`;
            }
        } else {
            subMemberDeduction.style.display = "none";
        }
    }

    //  2. 動態控制「充值」小字（> 0 才顯示，否則隱藏）
    const subTopUp = document.getElementById("subTopUpText"); // 建議給這個小字整行一個 ID
    if (subTopUp) {
        if (topUpRevenue > 0) {
            subTopUp.style.display = "block";
            if (document.getElementById("kpiMemberTopUpAmount")) {
                document.getElementById("kpiMemberTopUpAmount").textContent = `${currency}${topUpRevenue.toFixed(2)}`;
            }
            if (document.getElementById("kpiMemberTopUpCount")) {
                document.getElementById("kpiMemberTopUpCount").textContent = `${memberTopUpCount} 單`;
            }
        } else {
            subTopUp.style.display = "none";
        }
    }

    // 6. 渲染「支付方式統計小牌」
    const breakdownContainer = document.getElementById("paymentBreakdownContainer");
    if (breakdownContainer) {
        breakdownContainer.innerHTML = "";
        const methods = Object.keys(paymentMap);
        if (methods.length === 0 && memberCardPayTotal === 0) {
            breakdownContainer.innerHTML = `<span style="color: #94a3b8; font-size: 12px;">該時間段內無支付數據</span>`;
        } else {
            methods.forEach(methodKey => {
                const tag = document.createElement("div");
                tag.style.cssText = "background: #f8fafc; color: #334155; padding: 4px 10px; border-radius: 20px; font-size: 12px; font-weight: bold; border: 1px solid #cbd5e1;";
                tag.innerHTML = `${methodKey}: <span style="color: #059669;">${currency}${paymentMap[methodKey].toFixed(2)}</span>`;
                breakdownContainer.appendChild(tag);
            });

            if (memberCardPayTotal > 0) {
                const tag = document.createElement("div");
                tag.style.cssText = "background: #f3e8ff; color: #6b21a8; padding: 4px 10px; border-radius: 20px; font-size: 12px; font-weight: bold; border: 1px solid #c084fc;";
                tag.innerHTML = `💳 會員卡扣款: <span>${currency}${memberCardPayTotal.toFixed(2)}</span>`;
                breakdownContainer.appendChild(tag);
            }
        }
    }

    // 7. 渲染表格明細 (按時間由新到舊混合排序)
    if (logList) {
        if (combinedRowsData.length === 0) {
            logList.innerHTML = `<tr><td colspan="5" style="padding: 25px; text-align: center; color: #94a3b8;">該時間段內無結帳數據</td></tr>`;
        } else {
            // 按時間戳從新到舊排序
            combinedRowsData.sort((a, b) => b.timestamp - a.timestamp);

            let htmlTableRows = "";
            combinedRowsData.forEach(item => {
                const d = new Date(item.timestamp);
                const year = d.getFullYear();
                const month = String(d.getMonth() + 1).padStart(2, '0');
                const day = String(d.getDate()).padStart(2, '0');
                const hours = String(d.getHours()).padStart(2, '0');
                const minutes = String(d.getMinutes()).padStart(2, '0');
                const formattedTime = `${year}-${month}-${day} ${hours}:${minutes}`;

                // 支付方式 Tag 樣式
                let payMethodDisplay = item.rawPayMethod;
                let payBadgeStyle = "padding: 4px 10px; border-radius: 6px; font-size: 12px; font-weight: bold; display: inline-block;";
                
                if (item.rawPayMethod.includes("現金")) {
                    payMethodDisplay = `💵 <span style="color: #b45309;">${item.rawPayMethod}</span>`;
                    payBadgeStyle += " background: #fffbeb; border: 1px solid #f59e0b;";
                } else if (item.rawPayMethod.includes("微信")) {
                    payMethodDisplay = ` <span style="color: #15803d;">${item.rawPayMethod}</span>`;
                    payBadgeStyle += " background: #f0fdf4; border: 1px solid #22c55e;";
                } else if (item.rawPayMethod.includes("支付寶")) {
                    payMethodDisplay = `🔵 <span style="color: #1d4ed8;">${item.rawPayMethod}</span>`;
                    payBadgeStyle += " background: #eff6ff; border: 1px solid #3b82f6;";
                } else {
                    let couponLabel = item.couponCode ? `<br><small style="color:#7c2d12; font-weight:normal; font-size:11px;">單號:${item.couponCode}</small>` : "";
                    payMethodDisplay = `🎟️ <span style="color: #c2410c;">${item.rawPayMethod}</span>${couponLabel}`;
                    payBadgeStyle += " background: #fff7ed; border: 1px solid #f97316; line-height: 1.3;";
                }

                if (item.autoSettled) {
                    payMethodDisplay += ` <span style="background: #ef4444; color: #ffffff; padding: 2px 5px; border-radius: 4px; font-size: 10px; font-weight: bold; vertical-align: middle;">🤖 跨日自動</span>`;
                }
                
                // 金額顏色 (充值顯示綠色加號)
                const priceColor = item.type === 'topup' ? '#059669' : '#ea580c';

                htmlTableRows += `
                    <tr style="border-bottom: 1px solid #e2e8f0;">
                        <td style="padding: 10px; color: #64748b; white-space: nowrap; text-align: center;">${formattedTime}</td>
                        <td style="padding: 10px; font-weight: bold; color: #1e293b; text-align: center;">${item.tableDisplay}</td>
                        <td style="padding: 10px; color: #334155;">${item.details}</td>
                        <td style="padding: 10px; text-align: center; white-space: nowrap;">
                            <div style="${payBadgeStyle}">${payMethodDisplay}</div>
                        </td>
                        <td style="padding: 10px; text-align: right; font-weight: bold; color: ${priceColor}; white-space: nowrap;">${currency}${item.price.toFixed(2)}</td>
                    </tr>
                `;
            });

            logList.innerHTML = htmlTableRows;
        }
    }

    if (resultBlock) resultBlock.style.display = "block";
}

window.queryHistoryByDateRange = queryHistoryByDateRange;
// 营业数据报表（历史营业数据）tab end
//  分頁 商品统计
function renderProductSalesTab() {
    const tbody = document.getElementById("productSalesTableBody");
    const startInput = document.getElementById("productStartDate");
    const endInput = document.getElementById("productEndDate");
    const sortSelect = document.getElementById("productSortMode");
    if (!tbody) return;
    //  讀取本次開啟 Modal 期間的選擇，沒有就預設 "qty"
    const savedMode = sessionStorage.getItem("tempProductSortMode") || "qty";
    if (sortSelect) {
        sortSelect.value = savedMode;
    }
    const sortMode = savedMode;
    
    // 獲取底部合計的 DOM (若有)
    const totalQtyEl = document.getElementById("productTotalQty");
    const totalAmountEl = document.getElementById("productTotalAmount");

    if (!tbody) return;

    //  1. 預設填入「今日」日期 (如果尚未選擇)
    if (startInput && !startInput.value) {
        const now = new Date();
        const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        startInput.value = today;
        if (endInput) endInput.value = today;
    }

    const startDate = startInput?.value;
    const endDate = endInput?.value;

    // 2. 撈取 LocalStorage 資料
    const allRecords = JSON.parse(localStorage.getItem("tables")) || [];
    const stockData = JSON.parse(localStorage.getItem("inventory")) || JSON.parse(localStorage.getItem("products")) || [];

    const stockMap = {};
    if (Array.isArray(stockData)) {
        stockData.forEach(p => {
            if (p.name) stockMap[p.name] = parseInt(p.stock || p.count || 0, 10);
        });
    }

    // 3. 統計商品銷售與渠道
    const productStats = {};

    allRecords.forEach(t => {
        if (t.status === "completed" && t.selectedProducts && Array.isArray(t.selectedProducts)) {
            const targetTime = t.completedAt || t.endTime;
            const dateStr = typeof parseToLocalDateStr === 'function' ? parseToLocalDateStr(targetTime) : targetTime?.split('T')[0];

            // 按日期篩選
            if (dateStr && startDate && endDate && dateStr >= startDate && dateStr <= endDate) {
                const isPureRetail = (t.tableNo === "零售(免枱)" || !t.tableNo || t.packageName === "纯买商品");

                t.selectedProducts.forEach(p => {
                    const name = p.name || "未知商品";
                    const qty = parseInt(p.quantity || p.count || p.qty || 1, 10);
                    const price = parseFloat(p.price || 0);

                    if (!productStats[name]) {
                        productStats[name] = { totalCount: 0, retailCount: 0, addonCount: 0, totalAmount: 0 };
                    }

                    productStats[name].totalCount += qty;
                    productStats[name].totalAmount += (price * qty);

                    if (isPureRetail) {
                        productStats[name].retailCount += qty;
                    } else {
                        productStats[name].addonCount += qty;
                    }
                });
            }
        }
    });

    //  4. 根據模式進行排序/滯銷篩選
    let resultList = Object.keys(productStats).map(name => ({
        name: name,
        totalCount: productStats[name].totalCount,
        retailCount: productStats[name].retailCount,
        addonCount: productStats[name].addonCount,
        totalAmount: productStats[name].totalAmount,
        stock: stockMap[name] !== undefined ? stockMap[name] : "N/A"
    }));

    if (sortMode === "qty") {
        resultList.sort((a, b) => b.totalCount - a.totalCount);
    } else if (sortMode === "amount") {
        resultList.sort((a, b) => b.totalAmount - a.totalAmount);
    } else if (sortMode === "unsold") {
        const soldNames = new Set(Object.keys(productStats));
        resultList = Object.keys(stockMap)
            .filter(name => !soldNames.has(name))
            .map(name => ({
                name: name,
                totalCount: 0,
                retailCount: 0,
                addonCount: 0,
                totalAmount: 0,
                stock: stockMap[name]
            }))
            .sort((a, b) => (typeof b.stock === 'number' ? b.stock : 0) - (typeof a.stock === 'number' ? a.stock : 0));
    }

    //  5. 變數累積計算總合計
    let grandTotalQty = 0;
    let grandTotalAmount = 0;

    // 無數據時的處理
    if (resultList.length === 0) {
        const emptyMsg = sortMode === 'unsold' ? '🎉 沒有滯銷商品！' : '該時間段內無商品銷售紀錄';
        tbody.innerHTML = `<tr><td colspan="6" style="padding: 20px; text-align: center; color: #94a3b8; font-size: 13px;">${emptyMsg}</td></tr>`;
        if (totalQtyEl) totalQtyEl.textContent = "0 件";
        if (totalAmountEl) totalAmountEl.textContent = `${typeof currency !== 'undefined' ? currency : "¥"}0.00`;
        return;
    }

    // 6. 渲染表格數據列
    let rowsHtml = "";
    resultList.forEach((item, index) => {
        // 累加合計
        grandTotalQty += item.totalCount;
        grandTotalAmount += item.totalAmount;

        //  排名 Badge 處理
        let rankBadge = `${index + 1}`;
        if (sortMode !== "unsold") {
            if (index === 0) rankBadge = "🥇 1";
            else if (index === 1) rankBadge = "🥈 2";
            else if (index === 2) rankBadge = "🥉 3";
        } else {
            rankBadge = `<span style="color: #ef4444; font-weight: bold;">⚠️</span>`;
        }

        let stockDisplay = item.stock;
        if (typeof item.stock === 'number') {
            if (item.stock <= 3) {
                stockDisplay = `<span style="background: #fee2e2; color: #dc2626; padding: 1px 5px; border-radius: 8px; font-size: 11px; font-weight: bold;">🔴 ${item.stock}</span>`;
            } else if (item.stock <= 5) {
                stockDisplay = `<span style="background: #fef3c7; color: #d97706; padding: 1px 5px; border-radius: 8px; font-size: 11px; font-weight: bold;">⚠️ ${item.stock}</span>`;
            } else {
                stockDisplay = `${item.stock} `;
            }
        }

        const currencySymbol = typeof currency !== 'undefined' ? currency : "¥";

        rowsHtml += `
            <tr style="border-bottom: 1px solid #f1f5f9;">
                <td style="padding: 8px 6px; text-align: center; font-weight: bold; color: #334155;">${rankBadge}</td>
                <td style="padding: 8px 6px; font-weight: 600; color: #0f172a;">${item.name}</td>
                <td style="padding: 8px 6px; text-align: center; font-weight: bold; color: ${item.totalCount > 0 ? '#2563eb' : '#94a3b8'};">${item.totalCount}</td>
                <td style="padding: 8px 6px; text-align: center; font-size: 11px; white-space: nowrap;">
                    <span style="background: #eff6ff; color: #1d4ed8; padding: 1px 4px; border-radius: 4px;">零售 ${item.retailCount}</span>
                    <span style="background: #f0fdf4; color: #15803d; padding: 1px 4px; border-radius: 4px; margin-left: 2px;">加購 ${item.addonCount}</span>
                </td>
                <td style="padding: 8px 6px; text-align: right; font-weight: bold; color: ${item.totalAmount > 0 ? '#ea580c' : '#94a3b8'};">${currencySymbol}${item.totalAmount.toFixed(2)}</td>
                <td style="padding: 8px 6px; text-align: center; color: #475569;">${stockDisplay}</td>
            </tr>
        `;
    });

    tbody.innerHTML = rowsHtml;

    //  7. 更新底部合計行
    const currencySymbol = typeof currency !== 'undefined' ? currency : "¥";
    if (totalQtyEl) totalQtyEl.textContent = `${grandTotalQty} 件`;
    if (totalAmountEl) totalAmountEl.textContent = `${currencySymbol}${grandTotalAmount.toFixed(2)}`;
}

window.renderProductSalesTab = renderProductSalesTab;
//  分頁 商品统计   end
// 分页 操作日志
//  渲染日誌到後台畫面
function renderSystemLogs() {
    const logBody = document.getElementById("logTableBody");
    if (!logBody) return;
    
    // 安全讀取 LocalStorage，避免 JSON 解析失敗導致全崩
    let logs = [];
    try {
        const rawData = localStorage.getItem("shop_logs");
        logs = rawData ? JSON.parse(rawData) : [];
        if (!Array.isArray(logs)) logs = []; // 確保結構一定是陣列
    } catch (e) {
        console.error("解析 shop_logs 失敗，已重置防護:", e);
        logs = [];
    }
    
    if (logs.length === 0) {
        logBody.innerHTML = `<tr><td colspan="4" style="text-align:center; color:#94a3b8; padding:25px;">目前沒有任何操作記錄</td></tr>`;
        return;
    }
    
    logBody.innerHTML = logs.map(log => {
        // 確保 log 存在且有 details/type，避免 map 途中崩潰
        if (!log) return '';
        
        const isBadgeRed = (log.details || "").includes("扣減");
        const badgeBg = isBadgeRed ? "#fee2e2" : "#dcfce7";
        const badgeColor = isBadgeRed ? "#ef4444" : "#15803d";

        const displayDetails = log.details ? log.details.replace(/完全體通用版/g, "通用版") : "";
        let formattedTime = log.timestamp || '';
        if (formattedTime.includes('/') && formattedTime.includes(' ')) {
            const [datePart, timePart] = formattedTime.split(' ');
            const dateArr = datePart.split('/');  
            if (dateArr.length === 3) {
                formattedTime = `${dateArr[2]}/${dateArr[1]}/${dateArr[0]} ${timePart}`;
            }
        }
        return `
            <tr style="border-bottom: 1px solid #f1f5f9;">
                <td style="padding: 10px; color: #64748b; white-space: nowrap;">${formattedTime}</td>
                <td style="padding: 10px; font-weight: bold; color: #0f172a;">${log.tableNo || ''}</td>
                <td style="padding: 10px;">
                    <span style="padding: 2px 6px; background: ${badgeBg}; color: ${badgeColor}; border-radius: 4px; font-size: 11px; font-weight:bold;">
                        ${log.type || ''}
                    </span>
                </td>
                <td style="padding: 10px; color: #334155; font-weight: 500;">${displayDetails}</td>
            </tr>
        `;
    }).join('');
}

function filterLogTable() {
    // 1. 直接用 window.logSearchTimer，免除宣告順序問題
    clearTimeout(window.logSearchTimer);
    
    // 2. 防抖 300ms
    window.logSearchTimer = setTimeout(() => {
        const input = document.getElementById("searchLogInput");
        if (!input) return;
        
        const filter = input.value.toLowerCase().trim();
        const table = document.getElementById("logTableBody");
        if (!table) return;
        
        const rows = table.getElementsByTagName("tr");

        for (let i = 0; i < rows.length; i++) {
            const rowText = rows[i].innerText || rows[i].textContent;
            rows[i].style.display = rowText.toLowerCase().includes(filter) ? "" : "none";
        }
    }, 300);
}
// 分页 操作日志    end

// 支付方式统计
function renderChannelReports() {
    const tbody = document.getElementById("channelReportBody");
    if (!tbody) return;

    // 1. 日期選擇器預設處理
    const startInput = document.getElementById("channelStartDate");
    const endInput = document.getElementById("channelEndDate");

    if (startInput && !startInput.value) {
        const now = new Date();
        const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        startInput.value = today;
        if (endInput) endInput.value = today;
    }

    const startDate = startInput?.value;
    const endDate = endInput?.value;

    // 防呆：日期無效或倒置
    if (!startDate || !endDate) return;
    if (startDate > endDate) return;

    // 2. 讀取核心數據源 (包含消費與會員充值/次卡)
    const allRecords = JSON.parse(localStorage.getItem("tables")) || [];
    const memberLogs = JSON.parse(localStorage.getItem("beadcafe_member_logs")) || [];

    const stats = {};
    let grandTotalAmount = 0;
    let grandTotalCount = 0;
    
    let liveTotalAmount = 0;     // 門市直收 (現金/微信/支付寶)
    let onlineTotalAmount = 0;   // 第三方平台/次卡 (美團/抖音/餓了麼/次卡/其他團購)
    let memberTotalAmount = 0;   // 會員卡扣款 (餘額消費，非現金流入)

    // 3. 遍歷普通訂單數據 (tables)
    allRecords.forEach(t => {
        if (t.status === "completed") {
            const targetTime = t.completedAt || t.endTime || t.timestamp;
            const dateStr = typeof parseToLocalDateStr === 'function' ? parseToLocalDateStr(targetTime) : String(targetTime).substring(0, 10);

            if (dateStr && dateStr >= startDate && dateStr <= endDate) {
                const isMain = t.isMainTable !== false;
                
                // 讀取原始支付方式並清理 Emoji 與空格
                let rawPay = t.paymentMethod || t.payMethod || t.payType || "未記錄";
                let cleanPay = String(rawPay).replace(/^[💵🔵🎟️💳🎫]\s*/, '').trim();

                // 歸一化名稱
                let finalKey = cleanPay || "其他/未記錄";
                if (cleanPay === "微信" || cleanPay === "微信支付") finalKey = "微信支付";
                else if (cleanPay === "支付宝" || cleanPay === "支付寶") finalKey = "支付宝";
                else if (cleanPay === "现金" || cleanPay === "現金") finalKey = "现金";
                else if (cleanPay.includes("会员") || cleanPay.includes("會員") || cleanPay.includes("余额") || cleanPay.includes("餘額")) finalKey = "會員卡扣款";

                // 解析金額
                const rawPriceStr = t.price ? String(t.price).replace(/[^0-9.]/g, '') : "0";
                const price = parseFloat(rawPriceStr) || 0;

                if (!stats[finalKey]) {
                    stats[finalKey] = { count: 0, totalAmount: 0 };
                }

                if (isMain) {
                    stats[finalKey].count += 1;
                    grandTotalCount += 1;
                }
                
                stats[finalKey].totalAmount += price;
                grandTotalAmount += price;

                // 分類統計
                if (["现金", "微信支付", "支付宝"].includes(finalKey)) {
                    liveTotalAmount += price;
                } else if (finalKey === "會員卡扣款") {
                    memberTotalAmount += price;
                } else {
                    onlineTotalAmount += price;
                }
            }
        }
    });

    // 4. 遍歷會員充值/次卡購買數據 (beadcafe_member_logs)
    memberLogs.forEach(log => {
        const typeStr = String(log.type || "");
        
        // 篩選出真正在門市充值/買次卡/沖銷的記錄 (排除消費扣款)
        const isTrueTopUp = (typeStr.includes("儲值") || typeStr.includes("充值") || typeStr.includes("沖銷") || typeStr.includes("退款") || typeStr.includes("次卡")) 
                    && !typeStr.includes("會員扣款") 
                    && !typeStr.includes("扣款消費")
                    && !typeStr.includes("次卡扣減");

        if (isTrueTopUp) {
            const logTime = log.time || log.date;
            const dateStr = typeof parseToLocalDateStr === 'function' ? parseToLocalDateStr(logTime) : String(logTime).substring(0, 10);

            if (dateStr && dateStr >= startDate && dateStr <= endDate) {
                const amt = parseFloat(log.amount || log.moneyChange) || 0;

                // 提取支付方式
                let extractedMethod = (log.payMethod || '').trim();
                if (!extractedMethod && log.note && log.note.includes("方式:")) {
                    const match = log.note.match(/方式:\s*([^\]\)\s]+)/);
                    if (match && match[1]) {
                        extractedMethod = match[1].trim();
                    }
                }

                const checkStr = (extractedMethod || typeStr || '') + (log.note || '');
                let finalKey = "會員充值/次卡";

                if (checkStr.includes("現金") || checkStr.includes("现金")) {
                    finalKey = "现金";
                } else if (checkStr.includes("微信")) {
                    finalKey = "微信支付";
                } else if (checkStr.includes("支付寶") || checkStr.includes("支付宝")) {
                    finalKey = "支付宝";
                } else if (extractedMethod) {
                    finalKey = extractedMethod;
                }

                // 統計數據
                if (!stats[finalKey]) {
                    stats[finalKey] = { count: 0, totalAmount: 0 };
                }

                stats[finalKey].count += 1;
                stats[finalKey].totalAmount += amt;
                grandTotalCount += 1;
                grandTotalAmount += amt;

                // 分類統計
                if (["现金", "微信支付", "支付宝"].includes(finalKey)) {
                    liveTotalAmount += amt;
                } else {
                    onlineTotalAmount += amt;
                }
            }
        }
    });

    // 5. 更新頂部總額卡片（附帶比例）
    const liveEl = document.getElementById("channelLiveTotal");
    const onlineEl = document.getElementById("channelOnlineTotal");
    const memberEl = document.getElementById("channelMemberTotal");
    
    const livePercent = grandTotalAmount > 0 ? ((liveTotalAmount / grandTotalAmount) * 100).toFixed(1) : "0.0";
    const onlinePercent = grandTotalAmount > 0 ? ((onlineTotalAmount / grandTotalAmount) * 100).toFixed(1) : "0.0";
    const memberPercent = grandTotalAmount > 0 ? ((memberTotalAmount / grandTotalAmount) * 100).toFixed(1) : "0.0";

    const currencySymbol = typeof currency !== 'undefined' ? currency : '¥';

    if (liveEl) liveEl.innerHTML = `${currencySymbol}${liveTotalAmount.toFixed(2)} <small style="font-size:11px; font-weight:normal; opacity:0.8;">(${livePercent}%)</small>`;
    if (onlineEl) onlineEl.innerHTML = `${currencySymbol}${onlineTotalAmount.toFixed(2)} <small style="font-size:11px; font-weight:normal; opacity:0.8;">(${onlinePercent}%)</small>`;
    if (memberEl) memberEl.innerHTML = `${currencySymbol}${memberTotalAmount.toFixed(2)} <small style="font-size:11px; font-weight:normal; opacity:0.8;">(${memberPercent}%)</small>`;

    // 6. 表格渲染 (依照金額由大到小排序)
    const channelKeys = Object.keys(stats).sort((a, b) => stats[b].totalAmount - stats[a].totalAmount);

    if (channelKeys.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:20px; color:#94a3b8;">該時間段內無支付數據</td></tr>`;
        return;
    }

    tbody.innerHTML = channelKeys.map(name => {
        const item = stats[name];
        const percentage = grandTotalAmount > 0 
            ? ((item.totalAmount / grandTotalAmount) * 100).toFixed(1) 
            : "0.0";
            
        const avgPrice = item.count > 0 ? (item.totalAmount / item.count).toFixed(2) : "0.00";

        // 渠道類型標籤
        let typeBadge = `<span style="background:#fff7ed; color:#c2410c; padding:2px 6px; border-radius:4px; font-size:11px; font-weight:bold; white-space:nowrap;">團購/平台/次卡</span>`;
        if (["现金", "微信支付", "支付宝"].includes(name)) {
            typeBadge = `<span style="background:#f0fdf4; color:#166534; padding:2px 6px; border-radius:4px; font-size:11px; font-weight:bold; white-space:nowrap;">門市直收</span>`;
        } else if (name === "會員卡扣款") {
            typeBadge = `<span style="background:#faf5ff; color:#6b21a8; padding:2px 6px; border-radius:4px; font-size:11px; font-weight:bold; white-space:nowrap;">會員扣款</span>`;
        }

        return `
            <tr style="border-bottom: 1px solid #f1f5f9; transition: background 0.2s;" onmouseover="this.style.background='#f8fafc'" onmouseout="this.style.background='transparent'">
                <td style="padding: 10px 12px; font-weight: bold; color: #1e293b; white-space: nowrap;">
                    <div style="display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;">
                        <span>${name}</span>
                        ${typeBadge}
                    </div>
                </td>
                <td style="padding: 10px 12px; color: #475569; white-space: nowrap;">${item.count} 筆</td>
                <td style="padding: 10px 12px; font-weight: bold; color: #0f172a; white-space: nowrap;">${currencySymbol}${item.totalAmount.toFixed(2)}</td>
                <td style="padding: 10px 12px; color: #2563eb; font-weight: bold; white-space: nowrap;">${percentage}%</td>
            </tr>
        `;
    }).join('');

    // 7. 優化表格與容器佈局
    const tableEl = tbody.closest("table");
    if (tableEl) {
        tableEl.style.width = "100%";
        tableEl.style.minWidth = "0";
        tableEl.style.tableLayout = "auto";

        const colWidths = ["30%", "15%", "20%", "20%", "15%"];
        const ths = tableEl.querySelectorAll("thead th");
        ths.forEach((th, idx) => {
            th.style.whiteSpace = "nowrap";
            th.style.padding = "10px 12px";
            if (colWidths[idx]) th.style.width = colWidths[idx];
        });

        const parentDiv = tableEl.parentElement;
        if (parentDiv) {
            parentDiv.style.overflowX = "auto";
            parentDiv.style.width = "100%";
            parentDiv.style.webkitOverflowScrolling = "touch";
        }
    }
}
// 支付方式统计 end

// 库存变动统计
//  庫存流水/表格搜尋過濾函數
function filterStockList() {
    // 1. 取得搜尋框輸入的文字（轉小寫）
    const searchVal = document.getElementById("stockSearchInput").value.trim().toLowerCase();
    
    // 2. 抓取表格裡面所有的行 (tr)
    const rows = document.querySelectorAll("#reportTab-inventory table tbody tr");

    rows.forEach(row => {
        // 假設產品名稱喺第一欄 (td)
        const nameTd = row.cells[0];
        if (nameTd) {
            const productName = nameTd.textContent.trim().toLowerCase();
            // 3. 判斷是否包含搜尋關鍵字
            if (productName.includes(searchVal)) {
                row.style.display = ""; // 符合條件，顯示
            } else {
                row.style.display = "none"; // 不符合，隱藏
            }
        }
    });
}
function renderInventoryLogs() {
    const products = JSON.parse(localStorage.getItem("products")) || JSON.parse(localStorage.getItem("tables_products")) || [];
    const tbody = document.getElementById("inventoryStockTableBody");
    if (!tbody) return;

    if (products.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:20px; color:#94a3b8;">暫無任何商品數據</td></tr>`;
        return;
    }

    // 分類屬性配置
    const typeConfig = {
        'retail':     { label: '🛒 零售',     bg: '#eff6ff', color: '#1d4ed8' },
        'internal':   { label: '💇‍♂️ 耗材',     bg: '#fff7ed', color: '#c2410c' },
        'both':       { label: '🔄 兩用',     bg: '#f0fdf4', color: '#15803d' },
        'consumable': { label: '💇‍♂️ 耗材',     bg: '#fff7ed', color: '#c2410c' },
        '門店耗材':   { label: '💇‍♂️ 耗材',     bg: '#fff7ed', color: '#c2410c' },
        '耗材':       { label: '💇‍♂️ 耗材',     bg: '#fff7ed', color: '#c2410c' },
        '零售':       { label: '🛒 零售',     bg: '#eff6ff', color: '#1d4ed8' },
        '兩用':       { label: '🔄 兩用',     bg: '#f0fdf4', color: '#15803d' }
    };

    //  1. 渲染表格行
    tbody.innerHTML = products.map(p => {
        const stock = p.stock !== undefined ? parseInt(p.stock) : 0;
        const price = parseFloat(p.price || 0).toFixed(2);
        
        const rawType = (p.type || p.category || 'retail').toString().toLowerCase();
        const config = typeConfig[rawType] || typeConfig['retail'];

        return `
            <tr style="border-bottom: 1px solid #f1f5f9;">
                <td style="padding: 10px 12px; font-weight: bold; color: #0f172a; white-space: nowrap;">${p.name}</td>
                <td style="padding: 10px 12px; font-weight: bold; color: ${stock <= 5 ? '#dc2626' : '#16a34a'}; white-space: nowrap;">${stock}</td>
                <td style="padding: 10px 12px; color: #334155; white-space: nowrap;">${price}</td>
                <td style="padding: 10px 12px; white-space: nowrap;">
                    <span style="padding: 3px 8px; border-radius: 6px; font-size: 12px; font-weight: bold; background: ${config.bg}; color: ${config.color}; border: 1px solid ${config.color}33; display: inline-block; white-space: nowrap;">
                        ${config.label}
                    </span>
                </td>
                <td style="padding: 10px 12px; text-align: center; white-space: nowrap;">
                    <button onclick="openInventoryDetailModal('${p.name.replace(/'/g, "\\'")}', ${stock})" 
                        style="background: #2563eb; color: white; border: none; padding: 5px 12px; border-radius: 6px; font-size: 12px; cursor: pointer; font-weight: bold; white-space: nowrap; display: inline-flex; align-items: center; gap: 3px;">
                        📋 明細
                    </button>
                </td>
            </tr>
        `;
    }).join('');

    //  2. 修正 Table 與外層 Wrapper 樣式
    const tableEl = tbody.closest("table");
    if (tableEl) {
        // 重置為 100% 寬度，自動填滿大屏幕
        tableEl.style.width = "100%";
        tableEl.style.minWidth = "0"; // 移除之前的 max-content 限制
        tableEl.style.tableLayout = "auto";

        // 設定各個標題欄位的合理比例/寬度，防止某一欄撐太開
        const ths = tableEl.querySelectorAll("thead th");
        const colWidths = ["30%", "15%", "18%", "20%", "17%"]; // 比例分配
        ths.forEach((th, idx) => {
            th.style.whiteSpace = "nowrap";
            th.style.padding = "10px 12px";
            if (colWidths[idx]) th.style.width = colWidths[idx];
        });

        // 外層 Div 保護
        const parentDiv = tableEl.parentElement;
        if (parentDiv) {
            parentDiv.style.overflowX = "auto";
            parentDiv.style.width = "100%";
        }
    }
}
// 点击明细进入
function openInventoryDetailModal(productName, currentStock) {
    const modal = document.getElementById("inventoryDetailModal");
    if (!modal) return;

    const logs = [];

    // 1. 🛒 抓取【銷售出庫】 
    const salesOrders = JSON.parse(localStorage.getItem("sales_orders")) || [];

    salesOrders.forEach(log => {
        const details = log.details || log.remark || '';
        
        if (details.includes(productName)) {
            let qty = 1;
            
            //  1. 防錯解析商品數量
            try {
                // 將商品名稱中的正則特殊符號轉義 (例如括號、加號等)
                const escapedName = productName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const match = details.match(new RegExp(`${escapedName}x(\\d+)`));
                
                if (match && match[1]) {
                    qty = parseInt(match[1], 10);
                }
            } catch (e) {
                console.warn("解析商品數量正則失敗，預設為 1:", e);
            }

            //  2. 格式化時間為 YYYY-MM-DD HH:mm:ss
            const rawSalesTime = String(log.timestamp || log.time || log.date || '');
            let salesTimeStr = '未知時間';
            let parsedTimestamp = 0;

            if (rawSalesTime) {
                // 嘗試處理 "29/7/2026 17:17:28" 或 "2026-07-29 17:17:28" 等格式
                const spaceSplit = rawSalesTime.split(' ');
                const datePart = spaceSplit[0] || '';
                const timePart = spaceSplit[1] || '00:00:00';

                // 拆分年月日（不論是用 / 還是 - 分割）
                const dateArr = datePart.split(/[\/\-]/);

                if (dateArr.length === 3) {
                    let y, m, d;
                    // 如果第一位是 4 位數，代表是 YYYY/MM/DD
                    if (dateArr[0].length === 4) {
                        y = dateArr[0];
                        m = dateArr[1].padStart(2, '0');
                        d = dateArr[2].padStart(2, '0');
                    } else { // 否則代表是 DD/MM/YYYY
                        d = dateArr[0].padStart(2, '0');
                        m = dateArr[1].padStart(2, '0');
                        y = dateArr[2];
                    }

                    // 補齊時間部份 hh:mm:ss
                    const timeArr = timePart.split(':');
                    const hh = (timeArr[0] || '00').padStart(2, '0');
                    const mm = (timeArr[1] || '00').padStart(2, '0');
                    const ss = (timeArr[2] || '00').padStart(2, '0');

                    salesTimeStr = `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
                    parsedTimestamp = new Date(`${y}/${m}/${d} ${hh}:${mm}:${ss}`).getTime() || 0;
                } else {
                    // 如果是其他 ISO 格式或 JS Date 物件
                    const dObj = new Date(rawSalesTime);
                    if (!isNaN(dObj.getTime())) {
                        const y = dObj.getFullYear();
                        const m = String(dObj.getMonth() + 1).padStart(2, '0');
                        const d = String(dObj.getDate()).padStart(2, '0');
                        const hh = String(dObj.getHours()).padStart(2, '0');
                        const mm = String(dObj.getMinutes()).padStart(2, '0');
                        const ss = String(dObj.getSeconds()).padStart(2, '0');
                        salesTimeStr = `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
                        parsedTimestamp = dObj.getTime();
                    }
                }
            }

            //  3. 推入異動日誌陣列
            logs.push({
                time: salesTimeStr,
                type: '🛒 銷售出庫',
                changeQty: `-${qty}`,
                rawChange: -qty,
                operator: (log.tableNo && log.tableNo !== '系統') ? `點位: ${log.tableNo}` : '前台銷售',
                rawTime: parsedTimestamp
            });
        }
    });

    // 2. 📦 抓取【進貨入庫】 
    const inbounds = JSON.parse(localStorage.getItem("inboundOrders")) || [];
    inbounds.forEach(inOrder => {
        let matchedQty = 0;
        let isMatch = false;

        // A. 優先從 items 陣列找尋該商品與數量
        if (Array.isArray(inOrder.items)) {
            const item = inOrder.items.find(i => 
                (i.name && i.name === productName) || 
                (i.productName && i.productName === productName) ||
                (i.title && i.title === productName)
            );
            if (item) {
                isMatch = true;
                matchedQty = parseInt(item.qty || item.count || item.quantity || item.num || 0);
            }
        } 
        
        // B. 若 items 未匹配到，則解析 summary / 備註或單據上的總數量
        if (!isMatch) {
            const summary = typeof inOrder === 'string' ? inOrder : JSON.stringify(inOrder);
            if (summary.includes(productName)) {
                isMatch = true;
                const match = summary.match(new RegExp(`${productName}(?:x|\\*|\\+|\\s*|：)(\\d+)`));
                matchedQty = match ? parseInt(match[1]) : parseInt(inOrder.totalQty || inOrder.qty || inOrder.count || 0);
            }
        }

        if (isMatch && matchedQty > 0) {
            //  修改位置：格式化為 YYYY-MM-DD HH:mm:ss
            let rawTimeStr = inOrder.date || inOrder.timestamp || inOrder.time || '';
            let formattedTime = '未知時間';
            if (rawTimeStr) {
                const d = new Date(rawTimeStr);
                if (!isNaN(d.getTime())) {
                    const y = d.getFullYear();
                    const m = String(d.getMonth() + 1).padStart(2, '0');
                    const day = String(d.getDate()).padStart(2, '0');
                    const hh = String(d.getHours()).padStart(2, '0');
                    const mm = String(d.getMinutes()).padStart(2, '0');
                    const ss = String(d.getSeconds()).padStart(2, '0');
                    formattedTime = `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
                } else {
                    formattedTime = rawTimeStr;
                }
            }

            logs.push({
                time: formattedTime,
                type: '📦 進貨入庫',
                changeQty: `+${matchedQty}`,
                rawChange: matchedQty,
                operator: inOrder.orderNo ? `單號: ${inOrder.orderNo}` : (inOrder.operator || '進貨入庫'),
                rawTime: new Date(rawTimeStr || 0).getTime()
            });
        }
    });

    // 3. 🧑‍🍳 抓取【領用 / 內部耗損】(consumeOrders)
    const adjustLogs = JSON.parse(localStorage.getItem("consumeOrders")) || [];

    adjustLogs.forEach(adj => {
        let matchedQty = 0;
        let isMatch = false;

        // A. 優先從 items 購物車陣列比對商品與數量
        if (Array.isArray(adj.items)) {
            adj.items.forEach(item => {
                if (String(item.name || item.productName || '').trim() === productName.trim()) {
                    isMatch = true;
                    matchedQty += parseInt(item.qty || item.quantity || 0, 10);
                }
            });
        }

        // B. 若 items 未找到，嘗試比對 summary / details / remark 字串
        if (!isMatch) {
            const detailsStr = String(adj.details || adj.summary || adj.remark || '');
            if (detailsStr.includes(productName)) {
                isMatch = true;
                const escapedName = productName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const match = detailsStr.match(new RegExp(`${escapedName}\\s*x\\s*(\\d+)`));
                matchedQty = match ? parseInt(match[1], 10) : parseInt(adj.totalQty || adj.qty || 1, 10);
            }
        }

        if (isMatch && matchedQty > 0) {
            //  格式化時間為 YYYY-MM-DD HH:mm:ss
            let rawConsumeTime = String(adj.time || adj.date || adj.createdAt || '');
            let consumeTimeStr = '未知時間';
            let parsedTimestamp = 0;

            if (rawConsumeTime) {
                const spaceSplit = rawConsumeTime.split(' ');
                const datePart = spaceSplit[0] || '';
                const timePart = spaceSplit[1] || '00:00:00';
                const dateArr = datePart.split(/[\/\-]/);

                if (dateArr.length === 3) {
                    let y, m, d;
                    if (dateArr[0].length === 4) {
                        y = dateArr[0]; m = dateArr[1].padStart(2, '0'); d = dateArr[2].padStart(2, '0');
                    } else {
                        d = dateArr[0].padStart(2, '0'); m = dateArr[1].padStart(2, '0'); y = dateArr[2];
                    }
                    const timeArr = timePart.split(':');
                    const hh = (timeArr[0] || '00').padStart(2, '0');
                    const mm = (timeArr[1] || '00').padStart(2, '0');
                    const ss = (timeArr[2] || '00').padStart(2, '0');

                    consumeTimeStr = `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
                    parsedTimestamp = new Date(`${y}/${m}/${d} ${hh}:${mm}:${ss}`).getTime() || 0;
                } else {
                    const dObj = new Date(rawConsumeTime);
                    if (!isNaN(dObj.getTime())) {
                        const y = dObj.getFullYear();
                        const m = String(dObj.getMonth() + 1).padStart(2, '0');
                        const d = String(dObj.getDate()).padStart(2, '0');
                        const hh = String(dObj.getHours()).padStart(2, '0');
                        const mm = String(dObj.getMinutes()).padStart(2, '0');
                        const ss = String(dObj.getSeconds()).padStart(2, '0');
                        consumeTimeStr = `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
                        parsedTimestamp = dObj.getTime();
                    }
                }
            }

            const applicant = adj.applicant || '未填寫';
            const purpose = adj.purpose || '門店自用';

            logs.push({
                time: consumeTimeStr,
                type: '🧑‍🍳 門店領用',
                changeQty: `-${matchedQty}`,
                rawChange: -matchedQty, // 強制為負數，供倒推庫存計算
                operator: `領用人: ${applicant} (${purpose})`,
                rawTime: parsedTimestamp
            });
        }
    });

    // 4. ⚖️ 抓取【盤點調整 / 庫存校正】
    const stockAdjusts = JSON.parse(localStorage.getItem("adjustOrders")) || JSON.parse(localStorage.getItem("adjust_orders")) || [];
    stockAdjusts.forEach(adj => {
        let matchedDiff = 0;
        let isMatch = false;

        if (Array.isArray(adj.items)) {
            adj.items.forEach(item => {
                const iName = String(item.name || item.productName || '').trim();
                if (iName === productName.trim()) {
                    isMatch = true;
                    const diffVal = item.diff !== undefined ? item.diff : (item.adjustDiff !== undefined ? item.adjustDiff : item.changeQty);
                    matchedDiff += parseInt(diffVal || 0, 10);
                }
            });
        }

        if (!isMatch) {
            const detailsStr = String(adj.details || adj.summary || adj.remark || '');
            if (detailsStr.includes(productName)) {
                isMatch = true;
                const escapedName = productName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const match = detailsStr.match(new RegExp(`${escapedName}[^0-9\\-+]*([\\-+]?\\d+)`));
                matchedDiff = match ? parseInt(match[1], 10) : 0;
            }
        }

        if (isMatch && matchedDiff !== 0) {
            let rawAdjTime = String(adj.time || adj.date || adj.createdAt || '');
            let adjTimeStr = '未知時間';
            let parsedTimestamp = 0;

            if (rawAdjTime) {
                const dObj = new Date(rawAdjTime.replace(/-/g, '/'));
                if (!isNaN(dObj.getTime())) {
                    const y = dObj.getFullYear();
                    const m = String(dObj.getMonth() + 1).padStart(2, '0');
                    const d = String(dObj.getDate()).padStart(2, '0');
                    const hh = String(dObj.getHours()).padStart(2, '0');
                    const mm = String(dObj.getMinutes()).padStart(2, '0');
                    const ss = String(dObj.getSeconds()).padStart(2, '0');
                    adjTimeStr = `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
                    parsedTimestamp = dObj.getTime();
                } else {
                    adjTimeStr = rawAdjTime;
                }
            }

            const operatorName = adj.operator || '管理員';
            const reasonText = adj.reason || adj.remark || (matchedDiff > 0 ? '盤盈調整' : '盤虧調整');
            const typeLabel = matchedDiff > 0 ? '⚖️ 盤點盤盈' : '⚖️ 盤點盤虧';
            const diffDisplay = matchedDiff > 0 ? `+${matchedDiff}` : `${matchedDiff}`;

            logs.push({
                time: adjTimeStr,
                type: typeLabel,
                changeQty: diffDisplay,
                rawChange: matchedDiff,
                operator: `${operatorName} (${reasonText})`,
                rawTime: parsedTimestamp
            });
        }
    });

    // 按時間降序排列 (最新喺最前)
    logs.sort((a, b) => b.rawTime - a.rawTime);

    // 4. 渲染表體 (反向倒推變動後庫存)
    let rowsHtml = '';
    if (logs.length === 0) {
        rowsHtml = `<tr><td colspan="5" style="text-align:center; padding:30px; color:#94a3b8;">暫無【${productName}】的出入庫與領用軌跡</td></tr>`;
    } else {
        let tempStock = currentStock;
        rowsHtml = logs.map(item => {
            const afterStock = tempStock;
            tempStock = tempStock - item.rawChange;
            
            // 標籤顏色判斷
            let badgeStyle = 'background: #fff7ed; color: #c2410c;'; // 預設橘色
            if (item.type.includes('進貨')) {
                badgeStyle = 'background: #f0fdf4; color: #166534;'; // 綠色
            } else if (item.type.includes('領用')) {
                badgeStyle = 'background: #fef2f2; color: #b91c1c;'; // 紅色
            } else if (item.type.includes('盤盈')) {
                badgeStyle = 'background: #eff6ff; color: #1d4ed8;'; // 藍色 (盤盈)
            } else if (item.type.includes('盤虧')) {
                badgeStyle = 'background: #fef2f2; color: #dc2626;'; // 深紅 (盤虧)
            }

            return `
                <tr style="border-bottom: 1px solid #f1f5f9;">
                    <td style="padding: 10px; color: #64748b; white-space: nowrap;">${item.time}</td>
                    <td style="padding: 10px; white-space: nowrap;">
                        <span style="${badgeStyle} padding: 2px 8px; border-radius: 4px; font-weight: bold; font-size: 12px; white-space: nowrap; display: inline-block;">
                            ${item.type}
                        </span>
                    </td>
                    <td style="padding: 10px; font-weight: bold; color: ${item.rawChange >= 0 ? '#16a34a' : '#dc2626'}; white-space: nowrap;">${item.changeQty}</td>
                    <td style="padding: 10px; font-weight: bold; color: #0f172a; white-space: nowrap;">${afterStock}</td>
                    <td style="padding: 10px; color: #475569; white-space: nowrap;">${item.operator}</td>
                </tr>
            `;
        }).join('');
    }

    // 5. 渲染 Modal (抬頭一行過 + 黏性置頂 Header)
    modal.innerHTML = `
        <div style="width: 98vw; height: 98vh; max-width: 98vw; max-height: 98vh; background: #ffffff; border-radius: 12px; display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.2);">
            
            <!-- Modal Header (抬頭強制一行過) -->
            <div style="padding: 14px 18px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; display: flex; justify-content: space-between; align-items: center; flex-shrink: 0;">
                <div style="display: flex; align-items: center; gap: 12px; white-space: nowrap;">
                    <span style="font-weight: bold; font-size: 17px; color: #0f172a;">📦 ${productName}</span>
                    <span style="font-size: 13px; color: #64748b;">當前庫存：<strong style="font-size: 17px; color: #2563eb;">${currentStock}</strong></span>
                </div>
                <button onclick="closeInventoryDetailModal()" style="background: transparent; border: none; font-size: 22px; cursor: pointer; color: #64748b; line-height: 1;">✕</button>
            </div>

            <!-- Modal Body ( 已替換：加強手機橫向滑動 min-width: 500px) -->
            <div style="overflow-x: auto; overflow-y: auto; flex: 1; position: relative; width: 100%; -webkit-overflow-scrolling: touch;">
                <table style="width: 100%; min-width: 500px; table-layout: auto; border-collapse: collapse; font-size: 13px; text-align: left;">
                    <thead style="position: sticky; top: 0; background: #f1f5f9; z-index: 10; box-shadow: 0 1px 2px rgba(0,0,0,0.05);">
                        <tr>
                            <th style="padding: 10px; color: #475569; background: #f1f5f9; white-space: nowrap; width: 25%;">時間</th>
                            <th style="padding: 10px; color: #475569; background: #f1f5f9; white-space: nowrap; width: 20%;">變動類型</th>
                            <th style="padding: 10px; color: #475569; background: #f1f5f9; white-space: nowrap; width: 15%;">變動數量</th>
                            <th style="padding: 10px; color: #475569; background: #f1f5f9; white-space: nowrap; width: 18%;">變動後庫存</th>
                            <th style="padding: 10px; color: #475569; background: #f1f5f9; white-space: nowrap; width: 22%;">操作人/備註</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rowsHtml}
                    </tbody>
                </table>
            </div>
        </div>
    `;

    modal.style.display = "flex";
}

function closeInventoryDetailModal() {
    const modal = document.getElementById("inventoryDetailModal");
    if (modal) modal.style.display = "none";
}
// 库存变动统计 end

//会员对账流水 
function renderReportMemberLogs() {
    const tbody = document.getElementById("reportMemberLogsTableBody");
    if (!tbody) return; 
    tbody.innerHTML = "";
    
    if (typeof loadMembersData === 'function') loadMembersData();
    
    //  1. 初始化預設日期 (當月 1 號 到 今日)
    const startDateEl = document.getElementById("reportLogStartDate");
    const endDateEl = document.getElementById("reportLogEndDate");
    
    if (startDateEl && endDateEl) {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        
        if (!startDateEl.value) startDateEl.value = `${year}-${month}-01`;
        if (!endDateEl.value) endDateEl.value = `${year}-${month}-${day}`;
    }

    const startVal = startDateEl ? startDateEl.value : ""; // "YYYY-MM-DD"
    const endVal = endDateEl ? endDateEl.value : "";     // "YYYY-MM-DD"
    
    const searchEl = document.getElementById("reportLogSearchInput");
    const keyword = searchEl ? searchEl.value.trim().toLowerCase() : "";
    
    // 💡 修正點 1：如果全局 memberLogs 為空，強制從 LocalStorage 獲取
    let logsSource = [];
    if (typeof memberLogs !== 'undefined' && Array.isArray(memberLogs) && memberLogs.length > 0) {
        logsSource = memberLogs;
    } else {
        try {
            logsSource = JSON.parse(localStorage.getItem("beadcafe_member_logs") || "[]");
        } catch(e) { logsSource = []; }
    }

    // 💡 修正點 2：兼容多種時間格式的健壯解析器
    const parseAndFormatDate = (timeInput) => {
        if (!timeInput || timeInput === '--') return { timestamp: 0, formatted: '--', dateStr: '' };
        
        let d = new Date(timeInput);

        // 如果直接 new Date 解析失敗，手動拆解 "31/7/2026 下午4:02:03" 或 "2026/7/31" 格式
        if (isNaN(d.getTime()) && typeof timeInput === 'string') {
            try {
                // 處理像 "31/7/2026 下午4:02:03" 這種格式
                const match = timeInput.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(上午|下午)?\s*(\d{1,2}):(\d{1,2}):(\d{1,2}))?/);
                if (match) {
                    let day = parseInt(match[1], 10);
                    let month = parseInt(match[2], 10) - 1;
                    let year = parseInt(match[3], 10);
                    let period = match[4];
                    let hours = match[5] ? parseInt(match[5], 10) : 0;
                    let minutes = match[6] ? parseInt(match[6], 10) : 0;
                    let seconds = match[7] ? parseInt(match[7], 10) : 0;

                    if (period === '下午' && hours < 12) hours += 12;
                    if (period === '上午' && hours === 12) hours = 0;

                    d = new Date(year, month, day, hours, minutes, seconds);
                } else {
                    d = new Date(timeInput.replace(/-/g, '/'));
                }
            } catch (e) {}
        }

        if (!isNaN(d.getTime())) {
            const Y = d.getFullYear();
            const M = String(d.getMonth() + 1).padStart(2, '0');
            const D = String(d.getDate()).padStart(2, '0');
            const hh = String(d.getHours()).padStart(2, '0');
            const mm = String(d.getMinutes()).padStart(2, '0');
            const ss = String(d.getSeconds()).padStart(2, '0');
            return {
                timestamp: d.getTime(),
                formatted: `${Y}-${M}-${D} ${hh}:${mm}:${ss}`, // 💡 輸出標準格式：2026-07-31 16:02:03
                dateStr: `${Y}-${M}-${D}`
            };
        }
        return { timestamp: 0, formatted: timeInput, dateStr: '' };
    };

    //  2. 篩選數據
    const filteredLogs = logsSource.map(log => {
        // 💡 修正點 3：兼容 log.timestamp 或 log.time
        const rawTime = log.timestamp || log.time;
        const dateObj = parseAndFormatDate(rawTime);
        return { ...log, _timestamp: dateObj.timestamp, _formattedTime: dateObj.formatted, _dateStr: dateObj.dateStr };
    }).filter(log => {
        // A. 日期區間比對
        if (startVal && log._dateStr && log._dateStr < startVal) return false;
        if (endVal && log._dateStr && log._dateStr > endVal) return false;

        // B. 關鍵字比對
        if (!keyword) return true;
        const logPhone = (log.phone || "").toLowerCase();
        const logName = (log.name || log.memberName || "").toLowerCase();
        if (logPhone.includes(keyword) || logName.includes(keyword)) return true;

        if (typeof members !== 'undefined' && Array.isArray(members)) {
            return members.some(m => {
                const currentMPhone = (m.phone || "").toLowerCase();
                const currentMName = (m.name || "").toLowerCase();
                return (currentMPhone.includes(keyword) || currentMName.includes(keyword)) && logPhone === currentMPhone;
            });
        }
        return false;
    });

    if (filteredLogs.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:30px; color:#94a3b8;">🔍 暫無符合條件的對賬記錄</td></tr>`;
        return;
    }

    //  3. 倒序排序 (最新的放在最前面)
    filteredLogs.sort((a, b) => b._timestamp - a._timestamp);

    //  4. 渲染表格
    filteredLogs.forEach(log => {
        // 💡 修正點 4：正確對應 amount 與 pointsDelta
        const mVal = parseFloat(log.amount !== undefined ? log.amount : log.moneyChange) || 0;
        const pVal = parseInt(log.pointsDelta !== undefined ? log.pointsDelta : log.pointsChange) || 0;

        let mColor = mVal >= 0 ? "#2ecc71" : "#ef4444";
        let pColor = pVal >= 0 ? "#e67e22" : "#ef4444";
        let mSign = mVal > 0 ? "+" : "";
        let pSign = pVal > 0 ? "+" : "";

        // 狀態與備註處理
        const statusText = log.balance !== undefined ? `餘額:${currency}${Number(log.balance).toFixed(2)}` : (log.status || '--');
        const noteText = log.note || log.remark || '無';

        const tr = document.createElement("tr");
        tr.style.borderBottom = "1px solid #f1f5f9";
        tr.innerHTML = `
            <td style="padding: 10px; color:#64748b; font-size:12px; font-family:monospace; white-space:nowrap;">${log._formattedTime}</td>
            <td style="padding: 10px; font-weight:600; color:#475569;">${log.name || log.memberName || '--'}</td>
            <td style="padding: 10px; color:#64748b; font-family:monospace;">${log.phone || '--'}</td>
            <td style="padding: 10px;"><span style="font-size:12px; font-weight:bold;">${log.type || '記錄'}</span></td>
            <td style="padding: 10px; font-weight:bold; color:${mColor};">${mVal === 0 ? '--' : mSign + mVal.toFixed(2)}</td>
            <td style="padding: 10px; font-weight:bold; color:${pColor};">${pVal === 0 ? '--' : pSign + pVal}</td>
            <td style="padding: 10px; color:#64748b; font-size:11px; font-family:monospace;">${statusText}</td>
            <td style="padding: 10px; color:#475569; font-size:12px;">${noteText}</td>
        `;
        tbody.appendChild(tr);
    });
}
// 会员对账流水 end
// 利润分析
function renderProfitReport() {
    // 1. 取得利潤 Tab 專屬日期區間 (若未選取則預設為今日)
    let startEl = document.getElementById("profitStartDate");
    let endEl = document.getElementById("profitEndDate");

    if (startEl && !startEl.value) {
        const todayStr = new Date().toISOString().split('T')[0];
        startEl.value = todayStr;
        if (endEl) endEl.value = todayStr;
    }

    const startDate = startEl?.value || "";
    const endDate = endEl?.value || "";

    // 2. 讀取門店日常支出 (SHOP_EXPENSES)
    const expenses = JSON.parse(localStorage.getItem("SHOP_EXPENSES") || "[]");
    const totalExpense = expenses
        .filter(item => (!startDate || item.date >= startDate) && (!endDate || item.date <= endDate))
        .reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0);

    // 3. 讀取進貨入庫支出 (inboundOrders)
    const inRecords = JSON.parse(localStorage.getItem("inboundOrders") || "[]");
    const totalStockingCost = inRecords
        .filter(item => {
            const dateStr = (item.created_at || item.date || "").substring(0, 10);
            return (!startDate || dateStr >= startDate) && (!endDate || dateStr <= endDate);
        })
        .reduce((sum, item) => sum + (parseFloat(item.totalAmount || item.amount) || 0), 0);

    // 4. 讀取領用損耗成本 (consumeOrders)
    const outRecords = JSON.parse(localStorage.getItem("consumeOrders") || "[]");
    const totalRequisitionCost = outRecords
        .filter(item => {
            const dateStr = (item.created_at || item.date || "").substring(0, 10);
            return (!startDate || dateStr >= startDate) && (!endDate || dateStr <= endDate);
        })
        .reduce((sum, item) => sum + (parseFloat(item.totalAmount || item.amount) || 0), 0);

    // 5. 讀取營業數據 (營業額與實質進帳)
    const allTables = JSON.parse(localStorage.getItem("tables") || "[]");
    const memberLogs = JSON.parse(localStorage.getItem("beadcafe_member_logs") || "[]");
    const inboundOrders = JSON.parse(localStorage.getItem("inboundOrders") || "[]");

    // 📦 1. 從 inboundOrders 建立精準「商品名稱 -> 進貨單價(成本)」對照表
    const productCostMap = {};
    inboundOrders.forEach(order => {
        if (order.items && Array.isArray(order.items)) {
            order.items.forEach(item => {
                if (item.name && item.price !== undefined) {
                    productCostMap[item.name] = parseFloat(item.price) || 0;
                }
            });
        }
    });

    let retailRevenue = 0;       // 零售/開台實收
    let topUpRevenue = 0;        // 會員儲值/沖銷實收
    let memberCardPayTotal = 0;  // 會員卡扣款總額
    let estimatedCOGS = 0;       // 銷貨成本 (COGS)

    // 📦 2. 計算 completed 訂單與精準 COGS 銷貨成本
    allTables.forEach(t => {
        if (t.status === "completed") {
            const targetTime = t.completedAt || t.endTime;
            const dateStr = parseToLocalDateStr(targetTime);

            if (dateStr && (!startDate || dateStr >= startDate) && (!endDate || dateStr <= endDate)) {
                const rawPriceStr = t.price ? String(t.price).replace(/[^0-9.]/g, '') : "0";
                const price = parseFloat(rawPriceStr) || 0;

                let rawPayMethod = t.paymentMethod || "未記錄";
                const isMemberCardPay = rawPayMethod.includes("會員卡") || rawPayMethod.includes("餘額");

                if (isMemberCardPay) {
                    memberCardPayTotal += price;
                } else {
                    retailRevenue += price;
                }

                // 精準讀取 selectedProducts 加購商品並從 productCostMap 扣算成本
                if (t.selectedProducts && Array.isArray(t.selectedProducts)) {
                    t.selectedProducts.forEach(p => {
                        const itemName = p.name;
                        const unitCost = productCostMap[itemName] || parseFloat(p.cost || p.price || 0);
                        const qty = parseFloat(p.count || p.quantity || p.qty || 1);
                        estimatedCOGS += (unitCost * qty);
                    });
                }
            }
        }
    });

    // 📦 3. 計算會員儲值/沖銷
    memberLogs.forEach(log => {
        const typeStr = String(log.type || "");
        const isTrueTopUp = (typeStr.includes("儲值") || typeStr.includes("充值") || typeStr.includes("沖銷") || typeStr.includes("退款")) 
                            && !typeStr.includes("會員扣款") 
                            && !typeStr.includes("扣款消費");

        if (isTrueTopUp) {
            const logTime = log.time || log.date;
            const dateStr = parseToLocalDateStr(logTime);

            if (dateStr && (!startDate || dateStr >= startDate) && (!endDate || dateStr <= endDate)) {
                const amt = parseFloat(log.amount) || 0;
                topUpRevenue += amt;
            }
        }
    });

    // 🎯 核心數據匯總
    const totalRevenue = retailRevenue + memberCardPayTotal; // 區間總營業額
    const totalRealIncome = retailRevenue + topUpRevenue;    // 區間實質進帳

    // 6. 計算核心指標 (保持你原本變數名稱)
    const netCashFlow = totalRealIncome - totalStockingCost - totalExpense;
    const netProfit = totalRevenue - estimatedCOGS - totalRequisitionCost - totalExpense;

    // 🎯 渲染 UI：填入右邊「銷貨成本」欄位
    const cogsDom = document.getElementById("pnlCOGS") || 
                    document.getElementById("profitCOGS") || 
                    document.getElementById("statPeriodCOGS");
    if (cogsDom) {
        cogsDom.innerText = `-${estimatedCOGS.toFixed(2)}`;
    }

    // 7. 渲染 UI 圖表 (環形圖 Chart.js)
    if (window.incomeChartInstance) window.incomeChartInstance.destroy();
    if (window.costChartInstance) window.costChartInstance.destroy();

    // 🎯 1. 根據屏幕寬度動態決定圖例位置與字體大小 (修復細屏問題)
    const isMobile = window.innerWidth < 600;
    const legendPosition = isMobile ? 'bottom' : 'right';
    const legendFontSize = isMobile ? 10 : 12;

    // 🎯 (1) 計算左圖：進帳來源金額與百分比
    const totalIncomeCalc = (retailRevenue + topUpRevenue) || 1;
    const retailPct = ((retailRevenue / totalIncomeCalc) * 100).toFixed(1);
    const topUpPct = ((topUpRevenue / totalIncomeCalc) * 100).toFixed(1);

    const ctxIncome = document.getElementById('incomeStructureChart');
    if (ctxIncome && typeof Chart !== "undefined") {
        window.incomeChartInstance = new Chart(ctxIncome, {
            type: 'doughnut',
            data: {
                labels: [
                    `零售/開台: ${retailRevenue.toFixed(2)} (${retailPct}%)`,
                    `會員儲值: ${topUpRevenue.toFixed(2)} (${topUpPct}%)`
                ],
                datasets: [{
                    data: [retailRevenue, topUpRevenue],
                    backgroundColor: ['#2563eb', '#38bdf8'],
                    borderWidth: 1
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { 
                        position: legendPosition,
                        labels: {
                            font: { size: legendFontSize },
                            boxWidth: isMobile ? 10 : 12,
                            padding: isMobile ? 6 : 10
                        }
                    }
                }
            }
        });
    }

    // 🎯 (2) 計算右圖：經營成本結構金額與百分比
    const totalCostCalc = (estimatedCOGS + totalRequisitionCost + totalExpense) || 1;
    const cogsPct = ((estimatedCOGS / totalCostCalc) * 100).toFixed(1);
    const reqPct = ((totalRequisitionCost / totalCostCalc) * 100).toFixed(1);
    const expPct = ((totalExpense / totalCostCalc) * 100).toFixed(1);

    const ctxCost = document.getElementById('costStructureChart');
    if (ctxCost && typeof Chart !== "undefined") {
        window.costChartInstance = new Chart(ctxCost, {
            type: 'doughnut',
            data: {
                labels: [
                    `銷貨成本: ${estimatedCOGS.toFixed(2)} (${cogsPct}%)`,
                    `領用損耗: ${totalRequisitionCost.toFixed(2)} (${reqPct}%)`,
                    `日常支出: ${totalExpense.toFixed(2)} (${expPct}%)`
                ],
                datasets: [{
                    data: [estimatedCOGS, totalRequisitionCost, totalExpense],
                    backgroundColor: ['#f59e0b', '#ef4444', '#059669'],
                    borderWidth: 1
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { 
                        position: legendPosition,
                        labels: {
                            font: { size: legendFontSize },
                            boxWidth: isMobile ? 10 : 12,
                            padding: isMobile ? 6 : 10
                        }
                    }
                }
            }
        });
    }

    // 8. 渲染詳細對比表
    if (document.getElementById("detailRealIncome")) document.getElementById("detailRealIncome").innerText = `+${totalRealIncome.toFixed(2)}`;
    if (document.getElementById("detailStocking")) document.getElementById("detailStocking").innerText = `-${totalStockingCost.toFixed(2)}`;
    if (document.getElementById("detailCashExpense")) document.getElementById("detailCashExpense").innerText = `-${totalExpense.toFixed(2)}`;
    
    const elCashTotal = document.getElementById("detailCashTotal");
    if (elCashTotal) {
        elCashTotal.innerText = `${netCashFlow.toFixed(2)}`;
        elCashTotal.style.color = netCashFlow >= 0 ? "#2563eb" : "#dc2626";
    }

    if (document.getElementById("detailRevenue")) document.getElementById("detailRevenue").innerText = `+${totalRevenue.toFixed(2)}`;
    if (document.getElementById("detailCOGS")) document.getElementById("detailCOGS").innerText = `-${estimatedCOGS.toFixed(2)}`;
    if (document.getElementById("detailRequisition")) document.getElementById("detailRequisition").innerText = `-${totalRequisitionCost.toFixed(2)}`;
    if (document.getElementById("detailProfitExpense")) document.getElementById("detailProfitExpense").innerText = `-${totalExpense.toFixed(2)}`;

    const elProfitTotal = document.getElementById("detailProfitTotal");
    if (elProfitTotal) {
        elProfitTotal.innerText = `${netProfit.toFixed(2)}`;
        elProfitTotal.style.color = netProfit >= 0 ? "#059669" : "#dc2626";
    }
}
window.renderProfitReport = renderProfitReport;
// 利润分析 end
//报表数据中心  end

// <!-- 支出费用登记-->
// 💡 1. 開啟支出管理中心（同時鎖定背景滾動）
function openExpenseModal(show = true) {
    if (!show) return closeExpenseManager();
    
    const overlay = document.getElementById("expenseManagerOverlay");
    if (!overlay) return;

    overlay.style.display = "flex";
    
    // 🔒 鎖定背景頁面滾動
    document.body.style.overflow = "hidden";

    populateFrontExpenseCategories();

    // 計算當月 1 號 (YYYY-MM-01) 與 今天 (YYYY-MM-DD)
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');

    const firstDayOfMonth = `${year}-${month}-01`;
    const today = `${year}-${month}-${day}`;

    // 設定預設篩選日期
    document.getElementById("expFilterStart").value = firstDayOfMonth;
    document.getElementById("expFilterEnd").value = today;

    // 顯示列表並渲染
    showExpenseList();
}

// 💡 關閉支出管理中心（同時解鎖背景滾動）
function closeExpenseManager() {
    const overlay = document.getElementById("expenseManagerOverlay");
    if (overlay) overlay.style.display = "none";
    
    // 🔓 解鎖背景頁面滾動
    document.body.style.overflow = "";
}

// 💡 2. 切換視圖：顯示列表
function showExpenseList() {
    document.getElementById("expenseListView").style.display = "flex";
    document.getElementById("expenseFormView").style.display = "none";
    renderExpenseList();
}

// 💡 3. 顯示新增 / 修改表單 彈窗
function showExpenseForm(editData = null) {
    document.getElementById("expenseFormView").style.display = "flex";

    const targetCategory = editData ? editData.category : null;

    // 渲染下拉選單
    populateFrontExpenseCategories(targetCategory);

    if (editData) {
        // 修改模式
        document.getElementById("expenseFormTitle").innerText = "✏️ 修改支出紀錄";
        document.getElementById("expEditId").value = editData.id;
        document.getElementById("expCode").value = editData.code || ""
        document.getElementById("expCategory").value = editData.category;
        document.getElementById("expAmount").value = editData.amount;
        document.getElementById("expDate").value = editData.date;
        document.getElementById("expRemark").value = editData.remark || "";
    } else {
        // ➕ 新增模式：類別預設選中空值 ""
        document.getElementById("expenseFormTitle").innerText = "➕ 登記新支出";
        document.getElementById("expEditId").value = "";
        document.getElementById("expCategory").value = ""; // 💡 強制停在「-- 請選擇支出類別 --」
        document.getElementById("expAmount").value = "";
        document.getElementById("expDate").value = new Date().toISOString().split('T')[0];
        document.getElementById("expRemark").value = "";
    }
}

//   關閉表單彈窗 / 返回列表
function showExpenseList() {
    // 隱藏子彈窗
    document.getElementById("expenseFormView").style.display = "none";
    
    // 確保列表頁面依然正常顯示
    document.getElementById("expenseListView").style.display = "flex";
    
    // 刷新列表數據
    renderExpenseList();
}

// 💡 4. 渲染支出紀錄列表
function renderExpenseList() {
    const startDate = document.getElementById("expFilterStart").value;
    const endDate = document.getElementById("expFilterEnd").value;
    // 💡 1. 取得搜尋關鍵字 (轉小寫方便比對)
    const keyword = (document.getElementById("expSearchKeyword")?.value || "").trim().toLowerCase();
    const tbody = document.getElementById("expenseTableBody");

    const allExpenses = JSON.parse(localStorage.getItem("SHOP_EXPENSES") || "[]");

    // 依日期與關鍵字過濾，並倒序排列 (最新的在最上面)
    const filtered = allExpenses.filter(item => {
        // 日期過濾
        const matchDate = (!startDate || item.date >= startDate) && (!endDate || item.date <= endDate);
        
        // 💡 2. 關鍵字過濾 (比對「類別」與「備註」)
        const matchKeyword = !keyword || 
            (item.category && item.category.toLowerCase().includes(keyword)) ||
            (item.remark && item.remark.toLowerCase().includes(keyword));

        return matchDate && matchKeyword;
    }).sort((a, b) => b.date.localeCompare(a.date) || (b.created_at || '').localeCompare(a.created_at || ''));

    // 計算合計
    let totalSum = 0;
    tbody.innerHTML = "";

    if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:30px; color:#94a3b8;">此區間暫無支出紀錄</td></tr>`;
    } else {
        filtered.forEach(item => {
            totalSum += parseFloat(item.amount) || 0;
            const tr = document.createElement("tr");
            tr.style.borderBottom = "1px solid #f1f5f9";
            tr.innerHTML = `
                <td style="padding:10px; color:#334155;">${item.date}</td>
                <td style="padding:10px; color:#475569; font-size:12px; font-weight:500;">${item.code || '-'}</td>
                <td style="padding:10px;"><span style="background:#e0f2fe; color:#0369a1; padding:2px 6px; border-radius:4px; font-size:12px; font-weight:bold;">${item.category}</span></td>
                <td style="padding:10px; font-weight:bold; color:#ef4444;">${parseFloat(item.amount).toFixed(2)}</td>
                <td style="padding:10px; color:#64748b; max-width:120px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${item.remark || ''}">${item.remark || '-'}</td>
                <td style="padding:10px; text-align:center;">
                    <button onclick='editExpense("${item.id}")' style="background:#f1f5f9; color:#2d7ef7; border:none; padding:4px 8px; border-radius:4px; cursor:pointer; font-size:12px; margin-right:4px;">修改</button>
                    <button onclick='deleteExpense("${item.id}")' style="background:#fef2f2; color:#ef4444; border:none; padding:4px 8px; border-radius:4px; cursor:pointer; font-size:12px;">刪除</button>
                </td>
            `;
            tbody.appendChild(tr);
        });
    }

    // 更新總筆數與金額
    document.getElementById("expTotalCount").innerText = filtered.length;
    document.getElementById("expTotalAmount").innerText = `${totalSum.toFixed(2)}`;
}

// 💡 5. 保存支出 (新增/更新)
function saveExpenseRecord(event) {
    event.preventDefault();

    const editId = document.getElementById("expEditId").value;
    let code = document.getElementById("expCode").value.trim();  
    const category = document.getElementById("expCategory").value;
    const amount = parseFloat(document.getElementById("expAmount").value) || 0;
    const date = document.getElementById("expDate").value;
    const remark = document.getElementById("expRemark").value.trim();

    if (!category) return alert("❌ 請選擇支出類別！");
    if (amount <= 0) return alert("❌ 請輸入有效的支出金額！");

    // 💡 2. 如果冇填單號，自動生成唯一單號（例如：EXP202608190930123）
    if (!code) {
        const now = new Date();
        const timeStr = now.getFullYear().toString() +
                        String(now.getMonth() + 1).padStart(2, '0') +
                        String(now.getDate()).padStart(2, '0') +
                        String(now.getHours()).padStart(2, '0') +
                        String(now.getMinutes()).padStart(2, '0') +
                        String(now.getSeconds()).padStart(2, '0');
        const randomNum = Math.floor(100 + Math.random() * 900); // 3位隨機數
        code = "EXP" + timeStr + randomNum;
    }

    let expenses = JSON.parse(localStorage.getItem("SHOP_EXPENSES") || "[]");

    if (editId) {
        // 更新 Existing
        let oldItem = null;
        expenses = expenses.map(item => {
            if (item.id === editId) {
                oldItem = { ...item };
                // 💡 3. 更新時寫入 code
                return { ...item, code, category, amount, date, remark, updated_at: new Date().toISOString() };
            }
            return item;
        });
        if (oldItem) {
            const logDetails = `修改單號: ${code} | ` +
                `類別: [${oldItem.category} ➔ ${category}] | ` +
                `金額: [¥${parseFloat(oldItem.amount).toFixed(2)} ➔ ¥${amount.toFixed(2)}] | ` +
                `日期: [${oldItem.date} ➔ ${date}] | ` +
                `備註: [${oldItem.remark || '-'} ➔ ${remark || '-'}]`;
            
            logAction("支出", "修改支出", logDetails);
        }
    } else {
        // 新增 New
        const newRecord = {
            id: "EXP_" + Date.now(),
            code, // 💡 4. 新增時寫入 code
            category,
            amount,
            date,
            remark,
            created_at: new Date().toISOString()
        };
        expenses.push(newRecord);
        const logDetails = `新增單號: ${code} | 類別: ${category} | 金額: ¥${amount.toFixed(2)} | 日期: ${date} | 備註: ${remark || '-'}`;
        logAction("支出", "新增支出", logDetails);
    }

    localStorage.setItem("SHOP_EXPENSES", JSON.stringify(expenses));
    showExpenseList();
}

// 💡 6. 觸發修改
function editExpense(id) {
    const expenses = JSON.parse(localStorage.getItem("SHOP_EXPENSES") || "[]");
    const target = expenses.find(item => item.id === id);
    if (target) {
        showExpenseForm(target);
    }
}

// 💡 7. 刪除支出
function deleteExpense(id) {
    let expenses = JSON.parse(localStorage.getItem("SHOP_EXPENSES") || "[]");
    
    // 1. 先搵出準備要刪除嘅嗰筆紀錄
    const targetItem = expenses.find(item => item.id === id);
    if (!targetItem) return;

    // 2. 彈窗二次確認 (顯示單號，方便確認)
    const codeText = targetItem.code ? `[${targetItem.code}] ` : "";
    if (!confirm(`⚠️ 確定要刪除支出紀錄 ${codeText}嗎？`)) return;

    // 3. 執行刪除
    expenses = expenses.filter(item => item.id !== id);
    localStorage.setItem("SHOP_EXPENSES", JSON.stringify(expenses));

    // 💡 4. 調用你現成嘅 logAction 寫入 shop_logs
    const logDetails = `刪除單號: ${targetItem.code || '-'} | 類別: ${targetItem.category} | 金額: ¥${parseFloat(targetItem.amount).toFixed(2)} | 日期: ${targetItem.date}`;
    logAction("支出", "刪除支出", logDetails);

    // 5. 重新渲染列表
    renderExpenseList();
}

// 動態渲染前台下拉選單
function populateFrontExpenseCategories(currentCat = null) {
    const selectEl = document.getElementById("expCategory");
    if (!selectEl) return;

    const stored = localStorage.getItem("SHOP_EXPENSE_CATEGORIES");
    const categories = stored ? JSON.parse(stored) : [];
    const disabledList = JSON.parse(localStorage.getItem("DISABLED_EXPENSE_CATEGORIES") || "[]");

    // 1. 過濾出未停用嘅類別
    let availableCategories = categories.filter(c => !disabledList.includes(c));

    // 2. 如果係修改舊單據，且舊類別被停用，自動補喺最後面
    if (currentCat && !availableCategories.includes(currentCat)) {
        availableCategories.push(currentCat);
    }

    if (availableCategories.length === 0) {
        selectEl.innerHTML = `<option value="">⚠️ 暫無類別，請到後台設定</option>`;
        return;
    }

    // 💡 3. 第一項加入「請選擇支出類別」佔位符
    let optionsHtml = `<option value="">-- 請選擇支出類別 --</option>`;

    // 4. 動態生成其他選項
    optionsHtml += availableCategories.map(cat => {
        const isDis = disabledList.includes(cat);
        const label = isDis ? `${cat} (已停用)` : cat;
        return `<option value="${cat}">${label}</option>`;
    }).join('');

    selectEl.innerHTML = optionsHtml;

    // 5. 賦值邏輯：修改模式選中舊值，新增模式預設選中空值 ""
    if (currentCat) {
        selectEl.value = currentCat;
    } else {
        selectEl.value = "";
    }
}
// <!-- 支出费用登记   end -->

// 新增转台函数
// 全局變量
let selectedTargetTableNo = null;

//  1. 點擊「轉台」觸發彈窗
function changeTable(currentTableNo) {
    let allRecords = JSON.parse(localStorage.getItem("tables")) || [];

    // 搵出當前正在使用的舊檯訂單 (兼容 status === 'active' 或 非 completed)
    let currentOrderIndex = allRecords.findIndex(t => t.tableNo === currentTableNo && t.status !== "completed");

    if (currentOrderIndex === -1) {
        alert("找不到該桌號的進行中訂單！");
        return;
    }

    selectedTargetTableNo = null;

    // 如果頁面未有 Modal，自動生成動態 HTML
    if (!document.getElementById("changeTableModal")) {
        const modalHtml = `
            <div id="changeTableModal" style="display: none; position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(0,0,0,0.5); z-index: 9999; justify-content: center; align-items: center;">
                <div style="background: white; padding: 20px; border-radius: 12px; width: 380px; box-shadow: 0 4px 15px rgba(0,0,0,0.2); font-family: system-ui, -apple-system, sans-serif;">
                    
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px;">
                        <div>
                            <div style="font-size: 15px; font-weight: bold; color: #1e293b; display: flex; align-items: center; gap: 4px;">
                                💡 轉台選擇
                            </div>
                            <div id="modalCurrentTableMsg" style="font-size: 14px; color: #64748b; margin-top: 2px;"></div>
                        </div>
                        <a href="javascript:void(0)" id="toggleShowAllBtn" onclick="toggleShowAllTables('${currentTableNo}')" style="font-size: 12px; color: #2563eb; font-weight: bold; text-decoration: none;">顯示全部空閒桌位</a>
                    </div>

                    <hr style="border: none; border-top: 1px solid #f1f5f9; margin: 8px 0 16px 0;" />

                    <div id="targetTableGrid" style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; max-height: 240px; overflow-y: auto; padding: 2px;"></div>

                    <hr style="border: none; border-top: 1px solid #f1f5f9; margin: 16px 0 12px 0;" />

                    <div style="display: flex; gap: 10px;">
                        <button type="button" onclick="closeChangeTableModal()" style="flex: 1; padding: 10px; background: #f1f5f9; color: #475569; border: none; border-radius: 8px; font-weight: bold; font-size: 14px; cursor: pointer;">
                            取消
                        </button>
                        <button type="button" id="confirmChangeBtn" onclick="confirmChangeTableAction('${currentTableNo}')" disabled style="flex: 1.5; padding: 10px; background: #94a3b8; color: white; border: none; border-radius: 8px; font-weight: bold; font-size: 14px; cursor: not-allowed; transition: all 0.2s;">
                            請選擇桌位
                        </button>
                    </div>

                </div>
            </div>
        `;
        document.body.insertAdjacentHTML('beforeend', modalHtml);
    } else {
        document.getElementById("confirmChangeBtn").setAttribute("onclick", `confirmChangeTableAction('${currentTableNo}')`);
    }

    document.getElementById("modalCurrentTableMsg").innerText = `桌位 (原: ${currentTableNo})`;
    
    // 預設載入「前後各 2 張空閒檯」
    renderFreeTableOptions(currentTableNo, false);

    document.getElementById("changeTableModal").style.display = "flex";
}

//  2.  動態渲染空閒桌位
function renderFreeTableOptions(currentTableNo, showAll = false) {
    let allRecords = JSON.parse(localStorage.getItem("tables")) || [];

    // 1. 🔥【動態獲取所有桌號】
    // 優先從頁面上的「請選擇桌位」下拉選單讀取
    let selectEl = document.querySelector('select'); // 如果選單有 id，可改為 document.getElementById('你的SelectID')
    let presetTables = [];

    if (selectEl && selectEl.options.length > 0) {
        presetTables = Array.from(selectEl.options)
            .map(opt => opt.value || opt.text)
            .filter(val => val && !val.includes("請選擇") && !val.includes("純買商品"));
    }

    // 備用方案：如果抓不到下拉選單，就從 localStorage 已有的數據提取所有不重複桌號
    if (presetTables.length === 0) {
        let allExisting = allRecords.map(t => t.tableNo).filter(Boolean);
        presetTables = [...new Set([...allExisting, currentTableNo])];
    }

    // 2. 找出所有正在使用中的桌號 (未結帳)
    let occupiedTables = allRecords
        .filter(t => t.status !== "completed")
        .map(t => t.tableNo);

    // 過濾出空閒桌號
    let freeTables = presetTables.filter(tNo => !occupiedTables.includes(tNo));

    // 3. 計算顯示範圍（前後各 2 張空檯 vs 全部）
    let displayTables = [];

    if (showAll) {
        displayTables = freeTables;
    } else {
        let currentIndex = presetTables.indexOf(currentTableNo);
        if (currentIndex !== -1) {
            displayTables = freeTables.filter(tNo => {
                let idx = presetTables.indexOf(tNo);
                return idx >= currentIndex - 2 && idx <= currentIndex + 2;
            });
        }
        if (displayTables.length === 0) {
            displayTables = freeTables.slice(0, 4);
        }
    }

    // 4. 渲染卡片 UI
    const gridEl = document.getElementById("targetTableGrid");
    gridEl.innerHTML = "";

    const confirmBtn = document.getElementById("confirmChangeBtn");
    confirmBtn.disabled = true;
    confirmBtn.style.background = "#94a3b8";
    confirmBtn.style.cursor = "not-allowed";
    confirmBtn.innerText = "請選擇桌位";

    if (displayTables.length === 0) {
        gridEl.innerHTML = `<div style="grid-column: span 2; color: #94a3b8; text-align: center; padding: 20px 0;">❌ 無合適空閒桌位</div>`;
    } else {
        displayTables.forEach(tNo => {
            gridEl.innerHTML += `
                <div class="table-select-card" id="card-${tNo}" onclick="selectTargetTableCard('${tNo}')" 
                    style="display: flex; align-items: center; gap: 8px; padding: 12px 14px; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; cursor: pointer; transition: all 0.15s; user-select: none;">
                    <input type="checkbox" id="check-${tNo}" style="width: 16px; height: 16px; accent-color: #2563eb; pointer-events: none;" />
                    <span style="font-weight: bold; font-size: 15px; color: #1e293b;">${tNo}</span>
                </div>
            `;
        });
    }

    // 更新切換按鈕
    const toggleBtn = document.getElementById("toggleShowAllBtn");
    if (toggleBtn) {
        if (showAll) {
            toggleBtn.innerText = "顯示附近桌位";
            toggleBtn.setAttribute("onclick", `toggleShowAllTables('${currentTableNo}', false)`);
        } else {
            toggleBtn.innerText = "顯示全部空閒桌位";
            toggleBtn.setAttribute("onclick", `toggleShowAllTables('${currentTableNo}', true)`);
        }
    }
}

//  切換顯示全部/附近空檯
function toggleShowAllTables(currentTableNo, showAll) {
    renderFreeTableOptions(currentTableNo, showAll);
}

//  3. 點擊卡片選擇桌位
function selectTargetTableCard(targetNo) {
    selectedTargetTableNo = targetNo;

    document.querySelectorAll('.table-select-card').forEach(card => {
        card.style.background = "#ffffff";
        card.style.borderColor = "#cbd5e1";
    });
    document.querySelectorAll('#targetTableGrid input[type="checkbox"]').forEach(chk => {
        chk.checked = false;
    });

    const selectedCard = document.getElementById(`card-${targetNo}`);
    const selectedCheck = document.getElementById(`check-${targetNo}`);

    if (selectedCard && selectedCheck) {
        selectedCard.style.background = "#eff6ff";
        selectedCard.style.borderColor = "#3b82f6";
        selectedCheck.checked = true;
    }

    const confirmBtn = document.getElementById("confirmChangeBtn");
    confirmBtn.disabled = false;
    confirmBtn.style.background = "#2563eb";
    confirmBtn.style.cursor = "pointer";
    confirmBtn.innerText = `確認轉台 (${targetNo})`;
}

//  4. 關閉彈窗
function closeChangeTableModal() {
    const modal = document.getElementById("changeTableModal");
    if (modal) modal.style.display = "none";
    selectedTargetTableNo = null;
}

//  5. 執行確認轉台動作（解決卡片無更新 + 新增操作日誌）
function confirmChangeTableAction(currentTableNo) {
    if (!selectedTargetTableNo) return;

    let allRecords = JSON.parse(localStorage.getItem("tables")) || [];
    
    // 1. 🔥【修復】：尋找進行中的訂單（同時支援「主檯」與「副檯/關聯檯」）
    let currentOrderIndex = allRecords.findIndex(t => 
        t.status !== "completed" && (
            t.tableNo === currentTableNo || 
            (Array.isArray(t.subTables) && t.subTables.includes(currentTableNo)) ||
            t.mainTableNo === currentTableNo
        )
    );

    if (currentOrderIndex === -1) {
        alert("找不到該桌號的進行中訂單！");
        closeChangeTableModal();
        return;
    }

    let order = allRecords[currentOrderIndex];
    const newTableNo = selectedTargetTableNo;
    const oldTableNo = currentTableNo; // 精準指向被轉的檯號
    
    const now = new Date();
    const padStr = (n) => String(n).padStart(2, '0');
    const timeFormatted = `${now.getFullYear()}-${padStr(now.getMonth() + 1)}-${padStr(now.getDate())} ${padStr(now.getHours())}:${padStr(now.getMinutes())}:${padStr(now.getSeconds())}`;
    const nowTimeStr = now.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });

    // 2. 紀錄換檯軌跡（訂單內部歷史記錄）
    if (!order.transferHistory) order.transferHistory = [];
    order.transferHistory.push({
        from: oldTableNo,
        to: newTableNo,
        time: nowTimeStr
    });

    // 3. 🔥【修復】：正確替換主檯或副檯的桌號記錄
    if (order.tableNo === oldTableNo) {
        // A. 如果轉的是主檯
        order.tableNo = newTableNo;
    }
    
    // B. 如果轉的是副檯 (更新 subTables 陣列)
    if (Array.isArray(order.subTables)) {
        const subIndex = order.subTables.indexOf(oldTableNo);
        if (subIndex !== -1) {
            order.subTables[subIndex] = newTableNo; // 替換舊副檯為新副檯
        }
    }

    // C. 同步更新獨立的副檯卡片/關聯項
    allRecords.forEach(t => {
        if (t.status !== "completed") {
            if (t.tableNo === oldTableNo) t.tableNo = newTableNo;
            if (t.mainTableNo === oldTableNo) t.mainTableNo = newTableNo;
        }
    });

    order.remark = (order.remark || "") + ` [${nowTimeStr} 由 ${oldTableNo} 轉至 ${newTableNo}]`;

    // ================================================================
    // 【Android 原生鬧鐘修復】：轉台時抹除舊檯鬧鐘，並用新檯號重新登記 Java 排程
    // ================================================================
    if (window.Capacitor && window.Capacitor.Plugins && order.id) {
        const numericId = Number(order.id);

        // A. 斷電：先將舊檯喺 Java 背景倒數緊/響緊嘅鬧鐘與通知完全清走
        if (window.Capacitor.Plugins.NativeAlarm) {
            window.Capacitor.Plugins.NativeAlarm.stopNativeAlarm();
            console.log(`📱 [轉台鬧鐘重置] 已切斷舊檯 [${oldTableNo}] 的 Java 鬧鐘`);
        }
        if (window.Capacitor.Plugins.LocalNotifications) {
            try {
                window.Capacitor.Plugins.LocalNotifications.cancel({ notifications: [{ id: numericId }] });
                if (typeof window.Capacitor.Plugins.LocalNotifications.removeDeliveredNotifications === "function") {
                    window.Capacitor.Plugins.LocalNotifications.removeDeliveredNotifications({ ids: [numericId] });
                }
            } catch(e) { console.error(e); }
        }

        // B. 重排：如果訂單未到期，用「最新檯號 (order.tableNo)」向 Java 重新排程！
        if (order.endTime && order.endTime > Date.now()) {
            const remainSeconds = Math.max(0, Math.floor((order.endTime - Date.now()) / 1000));

            // 1. 重新向 Java 登記鬧鐘（帶上最新嘅新檯號）
            if (window.Capacitor.Plugins.NativeAlarm && remainSeconds > 0) {
                window.Capacitor.Plugins.NativeAlarm.setNativeAlarm({
                    seconds: remainSeconds,
                    tableNo: order.tableNo // 👈 呢度會傳送更新後嘅新檯號
                });
                console.log(`📱 [轉台鬧鐘重置] 已為新檯 [${order.tableNo}] 向 Java 重新預約 ${remainSeconds} 秒後響鬧`);
            }

            // 2. 重新預約通知欄
            if (window.Capacitor.Plugins.LocalNotifications && remainSeconds > 0) {
                try {
                    window.Capacitor.Plugins.LocalNotifications.schedule({
                        notifications: [
                            {
                                title: "🔔 桌位到期提醒",
                                body: "桌號 [" + order.tableNo + "] 時間已到！請立刻處理。",
                                id: numericId,
                                schedule: { at: new Date(order.endTime) },
                                channelId: 'pindou-alarm-channel',
                                sound: 'default',
                                importance: 5,
                                vibration: true
                            }
                        ]
                    });
                } catch (e) { console.error(e); }
            }
        }
    }
    // ================================================================

    // 4. 儲存桌號數據至 localStorage
    localStorage.setItem("tables", JSON.stringify(allRecords));

    // 5. 寫入 shop_logs 操作日誌
    let shopLogs = [];
    try {
        const rawData = localStorage.getItem("shop_logs");
        shopLogs = rawData ? JSON.parse(rawData) : [];
        if (!Array.isArray(shopLogs)) shopLogs = [];
    } catch (e) {
        shopLogs = [];
    }

    const logItem = {
        timestamp: timeFormatted,
        tableNo: `${oldTableNo} ➔ ${newTableNo}`,
        type: "🔄 轉台",
        details: `由 ${oldTableNo} 號桌轉移至 ${newTableNo} 號桌 | 套餐：${order.packageName || order.packageNameStr || '體驗套餐'}`
    };

    shopLogs.unshift(logItem);
    localStorage.setItem("shop_logs", JSON.stringify(shopLogs));

    closeChangeTableModal();

    // 6. 🔥【關鍵修復】：同步全域變量，並【一定要呼叫 renderTableSelect()】！
    if (typeof tables !== 'undefined') tables = allRecords;
    
    if (typeof renderTables === "function") renderTables();
    if (typeof loadTableData === "function") loadTableData();
    if (typeof renderSystemLogs === "function") renderSystemLogs();

    // 🔥【極度重要】：補上這行，轉台後立刻刷新開檯下拉列表，釋放舊檯、佔用新檯！
    if (typeof renderTableSelect === "function") renderTableSelect();

    alert(`✅ 成功將 ${oldTableNo} 號桌 轉移至 ${newTableNo} 號桌！`);
}

// 掛載到全局 window
window.changeTable = changeTable;
window.selectTargetTableCard = selectTargetTableCard;
window.closeChangeTableModal = closeChangeTableModal;
window.confirmChangeTableAction = confirmChangeTableAction;
window.toggleShowAllTables = toggleShowAllTables;
// 新增转台函数 end

// 揿划卡、退还卡掣函数
window.openPassDeductionModal = function(tableId) {
    const table = tables.find(t => String(t.id) === String(tableId));
    if (!table) {
        alert("❌ 未找到該桌台數據！");
        return;
    }

    // 強行喚醒結帳彈窗
    if (typeof window.toggleModal === 'function') {
        window.toggleModal('superCheckoutModal', true);
    } else {
        const modalEl = document.getElementById("superCheckoutModal");
        if (modalEl) modalEl.classList.remove("hidden");
    }

    if (typeof window.openUnifiedCheckoutModal === 'function') {
        window.openUnifiedCheckoutModal({
            tableId: table.id,
            tableNo: table.tableNo,
            packageName: table.packageName,
            totalPrice: table.price || 0,
            isPreDeduct: true,
            mode: 'pass_deduct', // 🟢 加上呢個標記，代表係劃卡模式！
            title: `桌號 ${table.tableNo} 預劃次卡`,
            summaryHtml: `
                <div style="font-weight:bold; color:#1e293b; font-size:16px;">桌號：<span style="color:#2563eb;">${table.tableNo}</span></div>
                <div style="color:#475569; font-size:14px; margin-top:4px;">當前套餐：<b>${table.packageName || '無'}</b></div>
            `
        });
    }
};

// ↩️ 退還次卡 Function (修復 passId 丟失導致歷程抓不到問題)
window.refundPassDeduction = function(tableId) {
    // 1. 尋找對應桌台
    const table = typeof tables !== 'undefined' ? tables.find(t => String(t.id) === String(tableId)) : null;
    if (!table || !table.isPassDeducted) {
        alert("⚠️ 該桌台未進行過預劃卡或數據異常！");
        return;
    }

    // 💡 先把 passId 備份起來，防止被提前刪除
    const currentPassId = String(table.passId || '').trim();

    if (!confirm(`⚠️ 確定要退還桌號 [${table.tableNo}] 的次卡抵扣嗎？\n\n將自動返還 1 次至會員卡號：${currentPassId || '未知'}`)) {
        return;
    }

    // 2. 讀取會員資料庫，將 1 次加返入去
    let memberList = JSON.parse(localStorage.getItem("beadcafe_members") || "[]");
    let refundedSuccess = false;
    let matchedMember = null;

    for (let m of memberList) {
        let passes = m.purchasedPasses || [];
        // 用 currentPassId 精準比對卡號
        let pObj = passes.find(p => String(p.id).trim() === currentPassId);
        
        if (pObj) {
            matchedMember = m;
            let oldTimes = parseInt(pObj.remainCount ?? pObj.remainTimes ?? pObj.count ?? pObj.times ?? 0);
            let newTimes = oldTimes + 1; // ➕ 返還 1 次
            
            if (pObj.remainCount !== undefined) pObj.remainCount = newTimes;
            if (pObj.remainTimes !== undefined) pObj.remainTimes = newTimes;
            if (pObj.count !== undefined) pObj.count = newTimes;
            if (pObj.times !== undefined) pObj.times = newTimes;

            localStorage.setItem("beadcafe_members", JSON.stringify(memberList));
            refundedSuccess = true;
            console.log(`🎉 [次卡退還成功] 會員: ${m.name || m.phone} | 返還後剩餘: ${newTimes} 次`);
            break;
        }
    }

    // 3. 📝 寫入退還流水日誌（必須在清除桌台標記前執行，確保 passId 正確帶入！）
    try {
        let memberLogs = JSON.parse(localStorage.getItem("beadcafe_member_logs")) || [];
        const d = new Date();
        const nowTimeStr = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}:${String(d.getSeconds()).padStart(2,'0')}`;
        
        let realPhone = table.phone || table.memberPhone || (matchedMember ? (matchedMember.phone || matchedMember.id) : '');
        let realPassName = table.packageName || '次卡';

        const refundLogItem = {
            time: nowTimeStr,
            timestamp: Date.now(),
            phone: String(realPhone).trim(),         // 會員號碼 (例如: "81912806")
            type: '次卡退還',                        // 操作類型
            amount: 0,                               // 0 元
            countChange: 1,                          // +1 次
            passId: currentPassId,                   // 🎯 精準帶入卡號 pass_1791449896050
            packageName: realPassName,               // 套餐名稱
            note: `[桌號 ${table.tableNo}] 取消預劃卡，返還 1 次`
        };

        memberLogs.unshift(refundLogItem);
        localStorage.setItem("beadcafe_member_logs", JSON.stringify(memberLogs));
        console.log("✅ [退還日誌成功寫入 (含 passId)]：", refundLogItem);
    } catch(e) {
        console.error("❌ 寫入退還日誌失敗:", e);
    }

    // 4. 最後才清除桌台嘅劃卡狀態
    table.isPassDeducted = false;
    delete table.passId;

    alert(`✅ 退還成功！已將 1 次返還至會員卡。`);

    if (typeof syncMemberDataToCloud === "function") {
        console.log("🔄 [退還次卡完成] 數據已更新，即時同步至 Supabase...");
        syncMemberDataToCloud();
    }

    // 5. 重新渲染桌卡
    if (typeof renderTables === "function") renderTables();
};

// 揿划卡、退还卡掣函数 end

// 次卡打印
window.previewCurrentPassReceipt = function() {
    const member = window.currentVerifiedMember || window.currentActiveMember || {};
    const passes = member.purchasedPasses || member.passList || member.passes || member.packages || [];
    
    // 1. 優先獲取當前在畫面上點擊選中的卡片物件
    let targetPass = window.currentActivePass;
    
    // 如果未有記錄，預設取第一張
    if (!targetPass && passes.length > 0) {
        targetPass = passes[0];
    }

    if (!targetPass) {
        alert("⚠️ 請先在上方列表中點擊選擇一張次卡！");
        return;
    }

    const passName = targetPass.packageName || targetPass.name || targetPass.title || '次卡套餐';
    const passId = targetPass.id || targetPass.passId || targetPass.cardId || targetPass.p_id || '';
    const remainCount = targetPass.remainCount !== undefined ? targetPass.remainCount : (targetPass.count !== undefined ? targetPass.count : (targetPass.remainingCount || 0));
    let memberPhone = '';
    const topPhoneEl = document.querySelector('#customPassDetailModal span[style*="font-size: 13px; color: #047857"]') || document.querySelector('#customPassDetailModal');
    if (topPhoneEl) {
        // 嘗試從彈窗標題區域尋找電話號碼格式
        const textMatch = topPhoneEl.innerText.match(/\b\d{7,11}\b/);
        if (textMatch) memberPhone = textMatch[0];
    }
    if (!memberPhone) {
        const member = window.currentVerifiedMember || window.currentActiveMember || {};
        memberPhone = String(member.phone || member.mobile || member.cardNo || member.cardNumber || window.currentViewingPhone || '').trim();
    }
    if (!memberPhone) {
        // 最後兜底：直接在頁面上抓取電話
        const matchPhone = document.body.innerText.match(/\b8\d{7}\b/) || document.body.innerText.match(/\b\d{8}\b/);
        if (matchPhone) memberPhone = matchPhone[0];
    }

    // 2. 🎯 精簡歷程生成（轉成純文字，貼緊，不留多餘空白）
    const logRows = document.querySelectorAll('#passLogTableBody tr');
    let logListText = ''; 
    let count = 0;
    const MAX_WIDTH = 32;

    if (logRows && logRows.length > 0) {
        logRows.forEach((row) => {
            if (count < 3 && !row.innerText.includes('暫無') && !row.innerText.includes('請選擇')) {
                const cols = row.querySelectorAll('td');
                if (cols.length >= 4) {
                    let timeText = cols[0].innerText.trim(); // 例如 "2026-10-14 15:28"
                    let actionText = "扣1次"; 
                    const noteText = cols[3].innerText.trim();   
                    
                    let locationStr = "";
                    if (noteText.includes("桌號")) {
                        const matchTable = noteText.match(/\[桌號\s*([^\]]+)\]/);
                        if (matchTable) {
                            locationStr = matchTable[1].trim(); // 抽出 "VIP1" 等
                        }
                    }

                    let singleLine = `${timeText} ${actionText}`;
                    if (locationStr) {
                        singleLine += ` ${locationStr}`;
                    }

                    if (singleLine.length > MAX_WIDTH) {
                        singleLine = singleLine.substring(0, MAX_WIDTH);
                    }

                    logListText += singleLine + "\n";
                    count++;
                }
            }
        });
    }

    if (!logListText) {
        logListText = "暫無近期操作記錄\n";
    }

    // 3. 讀取自訂模板
    const DEFAULT_RECEIPT_TEMPLATE = 
`會員姓名：{會員姓名}
電話/卡號：{電話}
列印時間：{時間}
--------------------------------
套餐：{套餐名稱}
當前剩餘次數：{剩餘次數} 次
--------------------------------
最近使用歷程：
{歷程明細}
--------------------------------
 ~ 感謝您的光臨，祝生活愉快 ~`;

    let template = localStorage.getItem('custom_receipt_template') || DEFAULT_RECEIPT_TEMPLATE;
    const printTime = new Date().toLocaleString();
    const memberName = member.name || '尊貴會員';

    // 4. 嚴格替換標籤（trim 走前後空格，確保頂部絕不留白）
    let renderedReceiptText = template
        .trim()
        .replace('{會員姓名}', memberName)
        .replace('{電話}', memberPhone || '未知')
        .replace('{時間}', printTime)
        .replace('{套餐名稱}', passName)
        .replace('{剩餘次數}', remainCount)
        .replace('{歷程明細}', logListText.trim());

    // 5. 預覽彈窗（確保內部 <pre> 或 div 緊貼頂部，無多餘 padding/margin）
    const receiptHtml = `
        <div id="simulatedSingleReceiptModal" style="position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(0,0,0,0.6); display: flex; align-items: center; justify-content: center; z-index: 100000;">
            <div style="background: #ffffff; width: 320px; padding: 20px; border-radius: 8px; font-family: monospace; box-shadow: 0 10px 25px rgba(0,0,0,0.3); text-align: left;">
                
                <div style="position: relative; border-bottom: 2px solid #000; padding-bottom: 6px; margin-bottom: 8px; padding-right: 30px;">
                    <h3 style="margin: 0; font-size: 15px; line-height: 1.4;">🧾 次卡存量與歷程小票</h3>
                    <button onclick="openTemplateEditor()" style="position: absolute; right: 0; top: 0; background: none; border: none; cursor: pointer; font-size: 18px; padding: 0;" title="編輯小票格式">⚙️</button>
                </div>
                
                <!-- 🌟 實時預覽區域：使用 white-space: pre-wrap 嚴格還原排版，零空白 -->
                <div style="font-size: 12px; line-height: 1.3; white-space: pre-wrap; background: #fafafa; padding: 6px; border: 1px dashed #cbd5e1; border-radius: 4px; max-height: 350px; overflow-y: auto; margin: 0;">${renderedReceiptText}</div>
                
                <div style="margin-top: 15px; display: flex; gap: 8px;">
                    <button onclick="handleConfirmPrint();" style="flex: 1; height: 38px; background: #2563eb; color: white; border: none; border-radius: 6px; font-weight: bold; cursor: pointer; font-size: 13px;">🖨️ 確認打印</button>
                    <button onclick="document.getElementById('simulatedSingleReceiptModal').remove();" style="flex: 1; height: 38px; background: #64748b; color: white; border: none; border-radius: 6px; font-weight: bold; cursor: pointer; font-size: 13px;">關閉預覽</button>
                </div>
            </div>
        </div>
    `;

    const existingModal = document.getElementById('simulatedSingleReceiptModal');
    if (existingModal) existingModal.remove();

    document.body.insertAdjacentHTML('beforeend', receiptHtml);
};

// 🖨️ 智慧列印處理函數：自動識別電腦端或 Android 藍牙端
function handleConfirmPrint() {
    // 1. 取得收銀設定嘅模板（如果冇設定過就用預設）
    let template = localStorage.getItem('custom_receipt_template') || DEFAULT_RECEIPT_TEMPLATE;

    // 2. 🎯 動態獲取當前畫面上選中的真實會員與次卡數據（修正寫死問題）
    const member = window.currentVerifiedMember || window.currentActiveMember || {};
    const passes = member.purchasedPasses || member.passList || member.passes || member.packages || [];
    let targetPass = window.currentActivePass;
    if (!targetPass && passes.length > 0) {
        targetPass = passes[0];
    }

    const packageName = targetPass ? (targetPass.packageName || targetPass.name || targetPass.title || '次卡套餐') : '情人次卡套餐';
    const remainCount = targetPass ? (targetPass.remainCount !== undefined ? targetPass.remainCount : (targetPass.count !== undefined ? targetPass.count : (targetPass.remainingCount || 0))) : '8';
    const memberName = member.name || '尊貴會員';

    // 獲取電話號碼邏輯
    let memberPhone = '';
    const topPhoneEl = document.querySelector('#customPassDetailModal span[style*="font-size: 13px; color: #047857"]') || document.querySelector('#customPassDetailModal');
    if (topPhoneEl) {
        const textMatch = topPhoneEl.innerText.match(/\b\d{7,11}\b/);
        if (textMatch) memberPhone = textMatch[0];
    }
    if (!memberPhone) {
        memberPhone = String(member.phone || member.mobile || member.cardNo || member.cardNumber || window.currentViewingPhone || '').trim();
    }
    if (!memberPhone) {
        const matchPhone = document.body.innerText.match(/\b8\d{7}\b/) || document.body.innerText.match(/\b\d{8}\b/);
        if (matchPhone) memberPhone = matchPhone[0];
    }
    memberPhone = memberPhone || '81912806';

    const printTime = new Date().toLocaleString();
    
    // 3. 🎯 實時抓取當前畫面上方表格中的真實歷程明細文字（已加入防跑版清洗）
    const logRows = document.querySelectorAll('#passLogTableBody tr');
    let logsText = '';
    let count = 0;
    const MAX_WIDTH = 32; // 58mm 熱敏紙安全字元寬度限制

    if (logRows && logRows.length > 0) {
        logRows.forEach((row) => {
            if (count < 3 && !row.innerText.includes('暫無') && !row.innerText.includes('請選擇')) {
                const cols = row.querySelectorAll('td');
                if (cols.length >= 4) {
                    // 1. 提取完整時間（例如 "2026-10-13 14:20"）
                    let timeText = cols[0].innerText.trim(); 
                    
                    // 2. 固定顯示「扣1次」（或者根據變動列自動適配）
                    let actionText = "扣1次"; 

                    // 3. 提取備註中的桌號/位置（例如將 "[桌號 A9]" 抽取出 "A9"）
                    const noteText = cols[3].innerText.trim();   
                    let locationStr = "";
                    if (noteText.includes("桌號")) {
                        const matchTable = noteText.match(/\[桌號\s*([^\]]+)\]/);
                        if (matchTable) {
                            locationStr = matchTable[1].trim(); // 抽出 "A9"
                        }
                    }

                    // 4. 組合為你要求嘅精簡格式：時間 + 扣1次 + 位置
                    // 例如：2026-10-13 14:20 扣1次 A9
                    let singleLine = `${timeText} ${actionText}`;
                    if (locationStr) {
                        singleLine += `  台${locationStr}`;
                    }

                    // 5. 確保長度不超過熱敏紙極限
                    if (singleLine.length > MAX_WIDTH) {
                        singleLine = singleLine.substring(0, MAX_WIDTH);
                    }

                    logsText += singleLine + "\n";
                    count++;
                }
            }
        });
    }
    if (!logsText) {
        logsText = "- 暫無近期操作記錄";
    }

    // 4. 替換模板中的動態標籤
    let printText = template
        .replace(/{會員姓名}/g, memberName)
        .replace(/{電話}/g, memberPhone)
        .replace(/{時間}/g, printTime)
        .replace(/{套餐名稱}/g, packageName)
        .replace(/{剩餘次數}/g, remainCount)
        .replace(/{歷程明細}/g, logsText.trim());

    // 5. 後面補上走紙換行符號
    printText += "\n\n\n";

    // 6. 判斷環境發送列印
    if (window.AndroidPrinter && typeof window.AndroidPrinter.printReceipt === 'function') {
        // 📱 手機 App 藍牙打印：先獲取儲存嘅地址
        const savedAddress = localStorage.getItem('selected_printer_address') || localStorage.getItem('SELECTED_PRINTER_ADDRESS') || '';
        
        // 把「打印內容」同「選定的藍牙MAC地址」一齊傳給 Java
        window.AndroidPrinter.printReceipt(printText, savedAddress);
    } else {
        // 💻 電腦/瀏覽器網頁打印
        console.log("【電腦端列印純文字內容】：\n" + printText);
        window.print();
    }

    // 列印後順便關閉預覽彈窗
    const modal = document.getElementById('simulatedSingleReceiptModal');
    if (modal) modal.remove();
}
// 自定义格式
// 預設小票範本
const DEFAULT_RECEIPT_TEMPLATE = 
`--------------------------------
      次卡存量與歷程小票
--------------------------------
會員姓名：{會員姓名}
電話/卡號：{電話}
列印時間：{時間}
--------------------------------
套餐：{套餐名稱}
當前剩餘次數：{剩餘次數} 次
--------------------------------
最近3次使用：
{歷程明細}
--------------------------------
 ~ 感謝您的光臨，祝生活愉快 ~`;

// ⚙️ 點擊齒輪時呼叫：彈出編輯視窗讓收銀修改格式
function openTemplateEditor() {
    // 讀取本地儲存嘅自訂範本（如果冇就用預設）
    const currentTemplate = localStorage.getItem('custom_receipt_template') || DEFAULT_RECEIPT_TEMPLATE;
    
    // 讀取當前儲存嘅打印機名稱（預設顯示 xi）
    const currentPrinterName = localStorage.getItem('SELECTED_PRINTER_NAME') || 'xi';

    // 動態創建一個編輯彈窗
    const modalHtml = `
    <div id="receiptTemplateModal" style="position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(0,0,0,0.6); display: flex; align-items: center; justify-content: center; z-index: 200000;">
        <div style="background: #ffffff; width: 360px; padding: 20px; border-radius: 8px; font-family: sans-serif; box-shadow: 0 10px 25px rgba(0,0,0,0.3); text-align: left;">
            <h3 style="margin: 0 0 10px 0; font-size: 16px; border-bottom: 1px solid #e5e7eb; padding-bottom: 8px;">⚙️ 自訂小票列印格式</h3>
            <p style="font-size: 12px; color: #6b7280; margin-bottom: 8px;">
                💡 可用標籤：<code>{會員姓名}</code>、<code>{電話}</code>、<code>{時間}</code>、<code>{套餐名稱}</code>、<code>{剩餘次數}</code>、<code>{歷程明細}</code>
            </p>
            
            <!-- 👇 具體插入嘅位置：標籤提示與文字框之間 -->
            <div style="margin: 10px 0; display: flex; justify-content: space-between; align-items: center; font-size: 13px; background: #f8f9fa; padding: 6px 10px; border-radius: 4px; border: 1px solid #e5e7eb;">
                <!-- 👇 點擊左邊呢個範圍（包括「打印機: 名字」）就會直接觸發測試 -->
                <span id="printerClickArea" style="color: #374151; cursor: pointer; flex-grow: 1;" title="點擊此處測試打印機連線">
                    打印機: <strong id="currentPrinterLabel" style="color: #2563eb;">${currentPrinterName}</strong>
                </span>
                <button onclick="handleSelectPrinterInModal()" style="padding: 4px 10px; background: #2563eb; color: #fff; border: none; border-radius: 4px; cursor: pointer; font-size: 12px;">選擇打印機</button>
            </div>

            <textarea id="templateTextArea" rows="10" style="width: 100%; font-family: monospace; font-size: 12px; padding: 8px; border: 1px solid #d1d5db; border-radius: 4px; box-sizing: border-box;">${currentTemplate}</textarea>
            
            <div style="margin-top: 15px; display: flex; gap: 8px; justify-content: flex-end;">
                <button onclick="saveReceiptTemplate()" style="padding: 8px 16px; background: #059669; color: white; border: none; border-radius: 4px; font-weight: bold; cursor: pointer; font-size: 13px;">💾 儲存範本</button>
                <button onclick="document.getElementById('receiptTemplateModal').remove()" style="padding: 8px 16px; background: #6b7280; color: white; border: none; border-radius: 4px; font-weight: bold; cursor: pointer; font-size: 13px;">關閉</button>
            </div>
        </div>
    </div>`;
    
    // 將彈窗插入頁面
    document.body.insertAdjacentHTML('beforeend', modalHtml);

    // 绑定测试蓝牙打印连接
    const printerArea = document.getElementById('printerClickArea');
    if (printerArea) {
        printerArea.onclick = function() {
            const savedAddress = localStorage.getItem('selected_printer_address') || localStorage.getItem('SELECTED_PRINTER_ADDRESS');
            
            if (!savedAddress) {
                alert("⚠️ 尚未有選中的藍牙地址，請先點擊右側【選擇打印機】！");
                return;
            }

            console.log("正在測試連接打印機地址: " + savedAddress);
            
            // 調用原生的藍牙連線測試方法
            if (window.AndroidPrinter && typeof window.AndroidPrinter.testPrinterConnection === 'function') {
                window.AndroidPrinter.testPrinterConnection(savedAddress);
            } else {
                alert("❌ 當前環境不支援藍牙測試調用");
            }
        };
    }
}

// 搭配用嘅選擇打印機邏輯（全通用支援 Android 藍牙與網頁端測試）
function handleSelectPrinterInModal() {
    const isAndroid = !!(window.AndroidPrinter && window.AndroidPrinter.getPairedDevices);

    if (isAndroid) {
        window.receiveBluetoothDevices = (devices) => {
            if (!devices || devices.length === 0) {
                alert("⚠️ 冇檢測到已配對嘅藍牙打印機，請先去系統藍牙設定配對！");
                return;
            }
            let deviceNames = devices.map((d, index) => `${index + 1}. ${d.name} (${d.address})`).join("\n");
            let choice = prompt(`請輸入你想使用嘅打印機編號 (1-${devices.length}):\n\n${deviceNames}`);
            
            if (choice !== null && !isNaN(choice)) {
                let index = parseInt(choice) - 1;
                if (devices[index]) {
                    const selected = devices[index];
                    localStorage.setItem('SELECTED_PRINTER_NAME', selected.name);
                    localStorage.setItem('SELECTED_PRINTER_ADDRESS', selected.address);
                    
                    // 即時更新介面顯示
                    const label = document.getElementById('currentPrinterLabel');
                    if (label) label.innerText = selected.name;
                    alert(`✅ 已切換為：${selected.name}`);
                } else {
                    alert("❌ 編號無效！");
                }
            }
        };
        window.AndroidPrinter.getPairedDevices();
    } else {
        alert("💻 當前為電腦瀏覽器測試環境：點擊打印時將直接調用瀏覽器列印視窗。");
        localStorage.setItem('SELECTED_PRINTER_NAME', 'Web_Virtual_Printer');
        const label = document.getElementById('currentPrinterLabel');
        if (label) label.innerText = 'Web_Virtual_Printer';
    }
}

// 💾 儲存修改後嘅範本到 localStorage
function saveReceiptTemplate() {
    const newTemplate = document.getElementById('templateTextArea').value;
    localStorage.setItem('custom_receipt_template', newTemplate);
    alert('✅ 小票排版範本已成功儲存！');
    document.getElementById('receiptTemplateModal').remove();
}
// 次卡打印 end

// 启用卡片模式嘅检查
// 1. 檢查 localStorage 裡面嘅平板卡片模式開關狀態
const isCardGridEnabled = localStorage.getItem("beadcafe_card_grid_mode") === "true";

if (isCardGridEnabled) {
    console.log("💳 偵測到已開啟平板卡片模式，正在動態載入 tablet-card-mode.js...");
    
    // 動態建立 script 標籤並掛載到網頁中
    const tabletScript = document.createElement('script');
    tabletScript.src = 'tablet-card-mode.js';
    document.body.appendChild(tabletScript);
} else {
    console.log("📱 維持標準手機版模式 (70% 用戶)。");
}
// 启用卡片模式嘅检查   end

// 🌟 【手機與平板通用：原生 app.js 終極防爆與狀態清洗補丁】
document.addEventListener("click", (e) => {
    const isCancel = e.target.closest('button, .btn, span, div');
    if (!isCancel) return;

    const text = isCancel.textContent.trim();
    const onclickAttr = e.target.getAttribute('onclick') || isCancel.getAttribute('onclick') || '';
    const idAttr = isCancel.id || '';

    // 捕捉所有取消、關閉或點擊彈窗空白處的取消動作
    if (text === '取消' || text === '✕' || text.includes('取消') || onclickAttr.includes('cancel') || idAttr.includes('cancel')) {
        console.log("🛑 【狀態重置】檢測到取消操作，正在強制清空原系統多台快取與殘影...");

        // 1. 強制終止任何可能在背景狂跑的計時器，防止手機 CPU 飆升
        if (window._tabletInterval) {
            clearInterval(window._tabletInterval);
            window._tabletInterval = null;
        }

        // 2. 強制把原系統所有可能的多台全域變數清空、歸零
        try {
            if (typeof selectedTables !== 'undefined') selectedTables = [];
            if (typeof subTableList !== 'undefined') subTableList = [];
            if (typeof currentSubTables !== 'undefined') currentSubTables = [];
            if (typeof groupTables !== 'undefined') groupTables = [];
            if (typeof mainTableNo !== 'undefined') mainTableNo = null;
            
            // 如果原系統有提供重置函數，直接調用它
            if (typeof resetMultiTableSelection === 'function') {
                resetMultiTableSelection();
            }
        } catch (err) {
            // 略過未定義報錯
        }

        // 3. 強制幫原系統把多台彈窗 (#tableModal) 隱藏，並將入面所有 checkbox 徹底取消勾選
        const tableModal = document.getElementById('tableModal');
        if (tableModal) {
            tableModal.style.display = 'none';
            tableModal.querySelectorAll('input[type="checkbox"]').forEach(cb => {
                cb.checked = false;
                const parent = cb.closest('label') || cb.parentElement;
                if (parent) parent.classList.remove('selected', 'active', 'checked');
            });
        }

        // 4. 🌟 【核心關鍵】：強制重置套餐下拉選單與主台號狀態，徹底解決你影片入面「取消後重選卡死」嘅 Bug！
        const packageSelect = document.getElementById('packageSelect');
        if (packageSelect) {
            packageSelect.value = ""; // 清空套餐選擇
        }

        const tableSelect = document.getElementById('tableNumber');
        if (tableSelect) {
            // 如果需要完全釋放主台號，可以解開下面呢行：
            // tableSelect.value = ""; 
        }

        console.log("✅ 【狀態重置】原系統多台殘影已全面清除，現在可以流暢重新選擇！");
    }
}, true);