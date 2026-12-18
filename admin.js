// admin.js 通用版 - 徹底與後台 HTML 的 ID 精準綁定

let tableMaster = JSON.parse(localStorage.getItem("tableMaster")) || ["A1", "A2", "A3", "VIP1"];
let timeOptions = JSON.parse(localStorage.getItem("timeOptions")) || [
  { minutes: 15, price: 15 },
  { minutes: 30, price: 25 },
  { minutes: 60, price: 50 }
];
let packages = JSON.parse(localStorage.getItem("packages")) || [
  { name: "1分钟體驗", minutes: 1, price: 20 },
  { name: "3分钟體驗", minutes: 3, price: 35 },
  { name: "5分钟體驗", minutes: 5, price: 50 }
];
let products = JSON.parse(localStorage.getItem("products")) || [
  { name: "鑰匙扣", price: 8 },
  { name: "冰箱貼", price: 10 },
  { name: "杯墊", price: 15 }
];

let currentPlatforms = JSON.parse(localStorage.getItem("pindou_custom_platforms")) || ["美团", "抖音", "大众点评"];

function saveAllToStorage() {
    localStorage.setItem("tableMaster", JSON.stringify(tableMaster));
    localStorage.setItem("timeOptions", JSON.stringify(timeOptions));
    localStorage.setItem("packages", JSON.stringify(packages));
    localStorage.setItem("products", JSON.stringify(products));
    console.log("✅ 數據已自動儲存至 LocalStorage");
}

// --- 備份與還原功能 ---
function exportData() {
    console.log("🚀 触发后台独立备份规则：开始打包并执行多端全自动分流写入...");

    // 🔥 全自动遍历当前系统 LocalStorage 的所有内容
    const data = {};
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        const value = localStorage.getItem(key);

        // 🌟 核心修复：只有当字符串以 [ 或 { 开头时（代表是数组或对象），才进行 JSON 解析
        if (value && (value.startsWith('[') || value.startsWith('{'))) {
            try {
                data[key] = JSON.parse(value);
            } catch (e) {
                data[key] = value; // 万一解析失败，降级用原字符串
            }
        } else {
            // 🌟 核心修复：像店名、时间戳等普通字串，坚决不进行 parse，确保还原时安卓系统不闪退
            data[key] = value;
        }
    }

    // 2. 自动生成标准化的日期与文件名
    const currentShopName = localStorage.getItem("shopName") || "拼豆体验馆";
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const seconds = String(now.getSeconds()).padStart(2, '0');
    const timeLabel = `${year}-${month}-${day}_${hours}-${minutes}-${seconds}`;

    const finalFileName = `${currentShopName}_营业备份_后台手动_${timeLabel}.json`;
    const allDataString = JSON.stringify(data, null, 2);

    // ===================================================================
    //  3. 核心分流处理：PC（NW.js 直接写硬盘）、Android（Capacitor）与 浏览器后备
    // ===================================================================

    // 🖥️ 场景 A：如果在 PC 电脑版环境 (NW.js)
    if (typeof require !== 'undefined') {
        try {
            const fs = require('fs');
            const path = require('path');

            // 自动检测 D 盘是否存在，存在就放 D 盘，不存在就放 C 盘
            let baseDrive = fs.existsSync('D:\\') ? 'D:\\' : 'C:\\';
            const backupDir = path.join(baseDrive, `${currentShopName}_自动备份文件夹`);

            // 如果文件夹不存在，全自动创建，不需要人工干预
            if (!fs.existsSync(backupDir)) {
                fs.mkdirSync(backupDir, { recursive: true });
            }

            // 拼接最终的绝对路径
            const finalFilePath = path.join(backupDir, finalFileName);

            // 🔥 核心底层：直接强行写入硬盘文件，完全在后台默默完成，绝不弹出浏览器的“另存为”选择路径窗口
            fs.writeFileSync(finalFilePath, allDataString, 'utf-8');

            console.log('💻 PC端硬盘后台直接写入成功：', finalFilePath);

            // 顺便同步更新备份时间戳，让前后台倒数重新计算
            localStorage.setItem("lastBackupTimestamp", Date.now().toString());

            alert(`💾 后台手动备份成功！已全自动安全写入硬盘：\n${finalFilePath}`);
            return; // 写入成功，直接拦截结束，不走下面的普通浏览器下载
        } catch (error) {
            console.error('💻 PC端实体硬写入失败，尝试切换至普通下载模式：', error);
        }
    }

// 📱 场景 B：如果在 Android 手机版环境 (Capacitor)
    else if (window.Capacitor && window.Capacitor.Plugins) {
        try {
            const Filesystem = window.Capacitor.Plugins.Filesystem || window.Capacitor.Plugins.FilesystemPlugin;

            if (!Filesystem) {
                alert("⚠️ 系统提示：手机端尚未成功载入 Filesystem 插件，请联络技术人员。");
                return;
            }

            // 避开 Android 拦截，将字符串转为 Base64
            const base64Data = btoa(unescape(encodeURIComponent(allDataString)));

            console.log("📱 Android端：首先尝试全自动写入 DOCUMENTS 文件夹...");

            // 🔥 🚀 【第一志愿】：全自动尝试写入 DOCUMENTS 文件夹，recursive: true 代表如果没有此文件夹就全自动创建
            Filesystem.writeFile({
                path: finalFileName,
                data: base64Data,
                directory: 'DOCUMENTS',
                recursive: true // 🌟 核心防呆：如果Documents文件夹不存在，安卓会自动强制创建它
            }).then((result) => {
                localStorage.setItem("lastBackupTimestamp", Date.now().toString());
                alert(`💾 备份成功！档案已全自动存入手机「文档/Documents」文件夹\n档名：${finalFileName}`);
            }).catch((err) => {
                // 🚨 【第二志愿自动补位】：万一 DOCUMENTS 文件夹真的被安卓系统死死拦截或不存在
                console.warn("⚠️ DOCUMENTS 写入失败，触发防呆机制，全自动无缝切换至 DOWNLOAD 文件夹...", err);

                Filesystem.writeFile({
                    path: finalFileName,
                    data: base64Data,
                    directory: 'DOWNLOAD', // 🌟 补位：改写到最不容易出错、最通用的“下载”文件夹
                    recursive: true        // 同样开启全自动创建功能
                }).then((downloadResult) => {
                    localStorage.setItem("lastBackupTimestamp", Date.now().toString());
                    alert(`💾 备份成功！(已全自动兼容补位)\n档案已安全存入手机「下载/Download」文件夹\n档名：${finalFileName}`);
                }).catch((downloadErr) => {
                    // 彻底失败的双重保险提示
                    alert('🚨 安卓双重备份均失败，请检查手机储存权限！\n错误日志：' + JSON.stringify(downloadErr));
                });
            });
            return; // 手机端处理完毕，拦截结束
        } catch (e) {
            alert('手机端转码失败：' + e);
            return;
        }
    }

    // 🌐 场景 C：普通网页浏览器测试后备（只有在既不是PC客户端、也不是手机APP时才会走到这里）
    const blob = new Blob([allDataString], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = finalFileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    localStorage.setItem("lastBackupTimestamp", Date.now().toString());
    alert("💾 浏览器测试环境：数据已导出下载。");
}
function importData(event) {
    const fileInput = event.target;
    const file = event.target.files[0];
    if (!file) return;

    // 強迫手動打大寫 RESET
    const doubleCheck = prompt("⚠️ 🚨 超級警告 🚨 ⚠️\n匯入備份將會【徹底清空當前系統】，並覆蓋為備份檔中的數據！\n目前的店名、桌位、套餐、產品、歷史營業數據與日誌將會被完全沖走！\n此操作無法還原！如果要繼續，請輸入大寫字母 RESET：");

    if (doubleCheck === "RESET") {
        const reader = new FileReader();
        reader.onload = function(e) {
            try {
                const data = JSON.parse(e.target.result);

                // 💡 【核心修改第一步】：一刀切洗底！
                // 寫入前直接清空當前瀏覽器 LocalStorage 的所有殘留垃圾（包括舊日誌、舊營業額、舊訂單）
                localStorage.clear();
                console.log("🧹 瀏覽器舊數據已完全清空，準備寫入新備份...");

                // 💡 【核心修改第二步】：精準安全寫入
                // 遍歷 JSON 物件，把備份裡的所有 Key 重新塞入乾淨的 LocalStorage
                Object.keys(data).forEach(key => {
                    if (data[key] !== null && data[key] !== undefined) {
                        if (typeof data[key] === "string") {
                            localStorage.setItem(key, data[key]);
                        } else {
                            localStorage.setItem(key, JSON.stringify(data[key]));
                        }
                    }
                });

                // 💡 【核心修改第三步】：大功告成提示與強制刷新
                alert("✅ 還原成功！系統所有殘留垃圾已清空，頁面即將重新整理載入。");
                location.reload(); // 強制刷新網頁，讓後台的店名、表格、日誌立刻重灌更新！

            } catch (err) {
                console.error("還原出錯:", err);
                alert("❌ 還原失敗：檔案格式不正確或已損壞！");
                fileInput.value = ""; // 清空選擇，方便下一次重新選擇
            }
        };
        reader.readAsText(file);
    } else {
        // 如果取消或打錯，直接攔截不執行
        alert("❌ 輸入錯誤或已取消還原，當前營業數據安全無恙。");
        fileInput.value = ""; // 🌟 防呆：把選擇的檔案清除，防止畫面卡住
    }
}
// --- 備份與還原功能結束 ---

// 💡 1. 背景靜默生成 12 位首次開啟時間碼 (YYYYMMDDHHmm)
function getOrCreateFirstOpenCode() {
    let code = localStorage.getItem("app_first_open_code");
    if (!code) {
        const now = new Date();
        const yyyy = now.getFullYear();
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        const dd = String(now.getDate()).padStart(2, '0');
        const hh = String(now.getHours()).padStart(2, '0');
        const min = String(now.getMinutes()).padStart(2, '0');
        
        code = `${yyyy}${mm}${dd}${hh}${min}`;
        localStorage.setItem("app_first_open_code", code); // 純背景存儲，不填入輸入框
    }
    return code;
}

// 💡 2. 完美融合版 saveShopName() 函數
function saveShopName() {
    const inputEl = document.getElementById("shopNameInput");
    const phoneEl = document.getElementById("shopPhoneInput");

    if (!inputEl) return;
    const newName = inputEl.value.trim();
    if (!newName) return alert("❌ 提示：店名唔可以留空！");

    // 獲取客人手動輸入嘅電話（如果冇填就係空字串 ""）
    const newPhone = phoneEl ? phoneEl.value.trim() : "";

    // 儲存數據到 LocalStorage
    localStorage.setItem("shopName", newName);
    localStorage.setItem("shopPhone", newPhone);

    // 順便確保背景 12 位時間碼已生成
    getOrCreateFirstOpenCode();

    // 更新網頁 Title
    document.title = `${newName} - 系統後台管理`;

    // ✨ 修正點：如果後台頂部有顯示店名文字的元素（如 shopNameTitle），順手幫它換新裝
    const titleEl = document.getElementById("shopNameTitle");
    if (titleEl) titleEl.textContent = newName;

    syncMemberDataToCloud();

    alert(`🎉 成功！店名已更改為：${newName}`);
}

// 💡 3. 頁面開啟時自動初始化（自動帶入店名/真實電話，並靜默生成背景時間碼）
document.addEventListener("DOMContentLoaded", function() {
    const inputEl = document.getElementById("shopNameInput");
    const phoneEl = document.getElementById("shopPhoneInput");
    const titleEl = document.getElementById("shopNameTitle");

    // 帶入已儲存嘅店名
    const savedName = localStorage.getItem("shopName") || "拼豆體驗館管理系統";
    if (inputEl) inputEl.value = savedName;
    if (titleEl) titleEl.textContent = savedName;
    document.title = `${savedName} - 系統後台管理`;

    // 帶入已儲存嘅電話（未填過就保持空白）
    const savedPhone = localStorage.getItem("shopPhone") || "";
    if (phoneEl) phoneEl.value = savedPhone;

    // 靜默生成背景 12 位時間碼（不影響任何 UI 顯示）
    getOrCreateFirstOpenCode();
});

function renderAll() {
    renderTableMaster();
    renderTimeOptions();
    renderPackages();
    renderProducts();
    renderAdminExpenseCategories();
    ensurePackagesHaveId();
    const currentShopName = localStorage.getItem("shopName") || "拼豆體驗館管理系統";
    document.title = `${currentShopName} - 系統後台管理`;
    const inputEl = document.getElementById("shopNameInput");
    if (inputEl) inputEl.value = currentShopName;
}

function renderTableMaster() {
    const tbody = document.getElementById("tableMasterBody");
    if(!tbody) return;
    tbody.innerHTML = "";
    tableMaster.forEach((t, idx) => {
        tbody.innerHTML += `<tr><td>${t} </td><td><button class="btn-del" onclick="deleteTableMaster(${idx})">刪除</button></td></tr>`;
    });
}
// 🚀 Tab 頁籤切換函數（支持 Tabs 樣式 + Dropdown 同步）
function switchAdminSelect(tabName) {
    // 1. 同步 Dropdown (手機版選單) 的選取值
    const selectEl = document.getElementById('adminModuleSelect');
    if (selectEl) selectEl.value = tabName;

    // 2. 更新電腦版 Tabs 藍色高亮樣式
    document.querySelectorAll('.admin-tab-btn').forEach(btn => {
        btn.style.color = '#64748b';
        btn.style.borderBottom = 'none';
    });
    const activeBtn = document.getElementById(`adminTabBtn-${tabName}`);
    if (activeBtn) {
        activeBtn.style.color = '#2563eb';
        activeBtn.style.borderBottom = '2px solid #2563eb';
    }

    // 3. 🎯 你原本嘅核心切換邏輯 (完全保留)
    document.querySelectorAll('.admin-tab-content').forEach(el => el.style.display = 'none');
    const target = document.getElementById('tab-' + tabName);
    if (target) target.style.display = 'block';
}

function addTableMaster() {
    const name = document.getElementById("tableName").value.trim();
    if(!name) return alert("請輸入桌位編號！");
    if(tableMaster.includes(name)) return alert("桌位編號重複！");
    tableMaster.push(name);
    saveAllToStorage();
    renderTableMaster();
    document.getElementById("tableName").value = "";
}
function deleteTableMaster(idx) {
    if(confirm("確定刪除此桌位？")) {
        //如果喺直接存储结果要加入呢句先可以用到回填功能
        const oldOpt = tableMaster[idx];

        console.log("執行刪除前，目前的 tableMaster:", tableMaster);
        
        tableMaster.splice(idx, 1); // 刪除動作
        saveAllToStorage(); // 儲存動作
        renderTableMaster(); // 更新畫面
        
        console.log("刪除完成，目前的 tableMaster:", tableMaster);
        
        // 檢查儲存後的內容
        const saved = localStorage.getItem("tableMaster");
        console.log("LocalStorage 裡面的內容是:", saved);
        
        if (JSON.parse(saved).length !== tableMaster.length) {
            alert("⚠️ 警告：儲存失敗！可能 LocalStorage 有問題。");
        }
        //  萬能回填一行搞定：傳入舊數據，並告訴它【輸入框ID】對應【數據庫欄位名】
        smartRollback(oldOpt, {
            "tableName": "oldOpt",
        });
    }
}

function renderTimeOptions() {
    const tbody = document.getElementById("timeOptionsBody");
    if(!tbody) return;
    tbody.innerHTML = "";

    const currentCurrency = localStorage.getItem("currency") || "";

    const safeOptions = timeOptions.map(opt => {
        if (opt && typeof opt === 'object' && opt.minutes !== undefined) return opt;
        const num = parseInt(opt) || 0;
        return { minutes: num, price: num }; // 舊純數字自動兜底：金額等於分鐘數
    });

    const sortedOptions = safeOptions.sort((a, b) => a.minutes - b.minutes);

    sortedOptions.forEach((opt) => {
        const mins = opt.minutes;
        const price = opt.price;

        // 💡 搵返呢個項目喺原本 timeOptions 陣列入面嘅真正索引
        const realIdx = timeOptions.findIndex(x => {
            const m = x && x.minutes !== undefined ? x.minutes : x;
            return parseInt(m) === mins;
        });

        // 🎯 嚴格輸出 3 欄 <td>，完美對齊後台 HTML 表格：加減時間 | 對應金額 | 操作
        tbody.innerHTML += `
            <tr>
                <td style="padding: 10px;">+${mins} / -${mins} 分鐘</td>
                <td style="padding: 10px; font-weight: bold; color: #e67e22;">${currentCurrency}${price}</td>
                <td style="padding: 10px;"><button class="btn-del" onclick="deleteTimeOption(${realIdx})">刪除</button></td>
            </tr>
        `;
    });
}

function addTimeOption() {
    const minInput = document.getElementById("timeOptValue");
    const priceInput = document.getElementById("timeOptPrice") || document.querySelector("input[placeholder*='金額']"); 
    
    if (!minInput) return;
    const minVal = parseInt(minInput.value);
    // 如果冇輸入金額，預設等同於分鐘數
    const priceVal = (priceInput && priceInput.value !== "") ? parseFloat(priceInput.value) : minVal; 

    if(!minVal || minVal <= 0) return alert("請輸入正確的分鐘數！");
    if(isNaN(priceVal) || priceVal < 0) return alert("請輸入正確的加收金額！");
    
    // 🌟 核心修復：改用 .some() 去檢查物件結構入面嘅分鐘數，避免舊代碼 includes 報錯卡死
    const isExist = timeOptions.some(opt => {
        const m = opt && opt.minutes !== undefined ? opt.minutes : opt;
        return m === minVal;
    });
    if(isExist) return alert("此時間按鈕已存在！");
    
    // 寫入全新帶有金額嘅物件結構
    timeOptions.push({ minutes: minVal, price: priceVal });
    saveAllToStorage();
    renderTimeOptions();
    
    // 清空輸入框
    minInput.value = "";
    if(priceInput) priceInput.value = "";
}

function deleteTimeOption(idx) {
    if(idx === -1 || idx >= timeOptions.length) return;
    if(confirm("確定刪除此项目？")) {
        const oldOpt = timeOptions[idx];
        timeOptions.splice(idx, 1);
        saveAllToStorage();
        renderTimeOptions();
            
        // 🎯 萬能回填一行搞定：傳入舊數據，並告訴它【輸入框ID】對應【數據庫欄位名】
        smartRollback(oldOpt, {
            "timeOptValue": "minutes",
            "timeOptPrice": "price"
        });
        
    }
}
// 套餐表格显示
function renderPackages() {
    const tbody = document.getElementById("packagesBody");
    if(!tbody) return;
    tbody.innerHTML = "";
    packages.forEach((pkg, idx) => {
        const count = pkg.table_count || 1;
        const isPassTag = pkg.is_pass ? '<span style="color:#059669; font-weight:bold;">✓ 允許</span>' : '<span style="color:#94a3b8;">--</span>';
        tbody.innerHTML += `<tr>
            <td>${pkg.name}</td>
            <td>${pkg.minutes} 分鐘</td>
            <td> ${pkg.price}</td>
            <td><b>${count}</b> 桌</td>
            <td>${isPassTag}</td>
            <td>
                <button style="background:#f39c12; color:white; border:none; padding:5px 10px; border-radius:4px; cursor:pointer;" onclick="editPackage(${idx})">修改</button>
                <button class="btn-del" onclick="deletePackage(${idx})">刪除</button>
            </td>
        </tr>`;
    });
}
// 套餐增加
function addPackage() {
    const name = document.getElementById("packageName").value.trim();
    const minInput = document.getElementById("packageMinutes").value;
    const priceInput = document.getElementById("packagePrice").value;
    const countInput = document.getElementById("packageTableCount") ? document.getElementById("packageTableCount").value : "1";

    const minutes = parseInt(minInput);
    const price = parseFloat(priceInput);
    const table_count = parseInt(countInput) || 1;
    const isPassElem = document.getElementById("packageIsPass");
    const is_pass = isPassElem ? isPassElem.checked : false;

    if (!name || isNaN(minutes) || isNaN(price) || minInput.trim() === "" || priceInput.trim() === "") {
        return alert("請輸入完整套餐資料！");
    }

    if (table_count < 1) {
        return alert("❌ 提示：佔用桌數最少為 1 桌！");
    }

    const isExist = packages.some(pkg => pkg.name === name);
    if(isExist) return alert("❌ 提示：此套餐名稱已存在！");

    packages.push({ 
        id: 'pkg_' + Date.now(), 
        name, 
        minutes, 
        price, 
        table_count, 
        is_pass 
    });
    saveAllToStorage();
    renderPackages();
    document.getElementById("packageName").value = "";
    document.getElementById("packageMinutes").value = "";
    document.getElementById("packagePrice").value = "";
    if(document.getElementById("packageTableCount")) {
        document.getElementById("packageTableCount").value = "1";
    }

    if(isPassElem) {
        isPassElem.checked = false;
    }
}
// 套餐修改
function editPackage(idx) {
    const pkg = packages[idx];
    
    // 1. 如果頁面上已經有舊嘅自訂彈窗，先移除
    const oldModal = document.getElementById("customEditPkgModal");
    if (oldModal) oldModal.remove();

    // 2. 💡 同時鎖死 body 同 html 的滾動，徹底清除右側捲軸
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';

    // 3. 動態生成自訂彈窗 HTML（優化排版：分鐘數與價格並排）
    const modalHtml = `
        <div id="customEditPkgModal" style="position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(0, 0, 0, 0.6); display: flex; align-items: center; justify-content: center; z-index: 99999; -webkit-user-select: none; user-select: none; padding: 15px; box-sizing: border-box; overflow: hidden;">
            <div style="background: #ffffff; width: 100%; max-width: 360px; padding: 20px; border-radius: 12px; box-shadow: 0 10px 25px rgba(0,0,0,0.3); font-size: 15px; color: #1e293b; box-sizing: border-box;">
                <h3 style="margin-top: 0; margin-bottom: 12px; font-size: 18px; color: #0f172a; text-align: center;">✏️ 修改套餐</h3>
                
                <!-- 第一行：套餐名稱 -->
                <div style="margin-bottom: 10px;">
                    <label style="display: block; font-weight: bold; margin-bottom: 3px; font-size: 13px; color: #475569;">套餐名稱：</label>
                    <input type="text" id="editPkgName" value="${pkg.name || ''}" style="width: 100%; height: 36px; padding: 6px 10px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 14px; box-sizing: border-box; color: #000; font-weight: bold;">
                </div>
                
                <!-- 第二行：分鐘數與價格（左右並排） -->
                <div style="display: flex; gap: 10px; margin-bottom: 10px;">
                    <div style="flex: 1;">
                        <label style="display: block; font-weight: bold; margin-bottom: 3px; font-size: 13px; color: #475569;">分鐘數：</label>
                        <input type="number" id="editPkgMins" value="${pkg.minutes || ''}" style="width: 100%; height: 36px; padding: 6px 10px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 14px; box-sizing: border-box; color: #000; font-weight: bold;">
                    </div>
                    <div style="flex: 1;">
                        <label style="display: block; font-weight: bold; margin-bottom: 3px; font-size: 13px; color: #475569;">價格 (元)：</label>
                        <input type="number" step="0.01" id="editPkgPrice" value="${pkg.price || ''}" style="width: 100%; height: 36px; padding: 6px 10px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 14px; box-sizing: border-box; color: #000; font-weight: bold;">
                    </div>
                </div>
                
                <!-- 第三行：佔用桌數 -->
                <div style="margin-bottom: 12px;">
                    <label style="display: block; font-weight: bold; margin-bottom: 3px; font-size: 13px; color: #475569;">佔用桌數：</label>
                    <input type="number" id="editPkgCount" value="${pkg.table_count || 1}" style="width: 100%; height: 36px; padding: 6px 10px; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 14px; box-sizing: border-box; color: #000; font-weight: bold;">
                </div>

                <!-- 第四行：允許買次卡 Checkbox -->
                <div style="margin-bottom: 16px; display: flex; align-items: center; gap: 8px; background: #f8fafc; padding: 8px 10px; border-radius: 6px; border: 1px solid #e2e8f0;">
                    <input type="checkbox" id="editPkgIsPass" ${pkg.is_pass ? 'checked' : ''} style="width: 18px; height: 18px; cursor: pointer;">
                    <label for="editPkgIsPass" style="font-weight: bold; font-size: 13px; color: #334155; cursor: pointer; user-select: none;">允許買次卡</label>
                </div>

                <!-- 底部按鈕區 -->
                <div style="display: flex; gap: 10px;">
                    <button type="button" id="editPkgCancelBtn" style="flex: 1; height: 38px; background: #e2e8f0; color: #475569; border: none; border-radius: 6px; font-weight: bold; cursor: pointer; font-size: 14px;">取消</button>
                    <button type="button" id="editPkgConfirmBtn" style="flex: 1; height: 38px; background: #2563eb; color: #ffffff; border: none; border-radius: 6px; font-weight: bold; cursor: pointer; font-size: 14px;">確定</button>
                </div>
            </div>
        </div>
    `;

    // 4. 將彈窗插入頁面最底端
    document.body.insertAdjacentHTML('beforeend', modalHtml);

    // 5. 關閉彈窗的共用清理函數
    const closeModal = () => {
        document.body.style.overflow = '';
        document.documentElement.style.overflow = '';
        const modal = document.getElementById("customEditPkgModal");
        if (modal) modal.remove();
    };

    // 6. 綁定「取消」按鈕事件
    document.getElementById("editPkgCancelBtn").onclick = closeModal;

    // 7. 綁定「確定」按鈕事件
    document.getElementById("editPkgConfirmBtn").onclick = function() {
        const newName = document.getElementById("editPkgName").value.trim();
        const newMins = document.getElementById("editPkgMins").value.trim();
        const newPrice = document.getElementById("editPkgPrice").value.trim();
        const newCount = document.getElementById("editPkgCount").value.trim();
        const newIsPass = document.getElementById("editPkgIsPass").checked;

        if (!newName || !newMins || !newPrice || !newCount) {
            return alert("❌ 修改失敗：所有欄位都不能為空！");
        }

        const parsedMins = parseInt(newMins);
        const parsedPrice = parseFloat(newPrice);
        const parsedCount = parseInt(newCount);

        if (isNaN(parsedMins) || parsedMins <= 0 || isNaN(parsedPrice) || parsedPrice < 0 || isNaN(parsedCount) || parsedCount < 1) {
            return alert("❌ 修改失敗：請輸入正確的數字格式（桌數最少為 1）！");
        }

        const currentPkgId = pkg.id || ('pkg_' + Date.now());
        const oldPkgName = pkg.name;

        // 清理套餐舊名稱的輔助函數（去除前後空白）
        const cleanOldName = String(oldPkgName || "").trim();

        // 更新套餐主體資料
        packages[idx] = { 
            id: currentPkgId,
            name: newName, 
            minutes: parsedMins, 
            price: parsedPrice, 
            table_count: parsedCount, 
            is_pass: newIsPass 
        };

        try {
            let members = JSON.parse(localStorage.getItem("beadcafe_members")) || [];
            let matchCount = 0;
            let hasUpdated = false;

            members.forEach((member, mIdx) => {
                const passesKey = ['purchasedPasses', 'passList', 'passes', 'packages'].find(key => Array.isArray(member[key]));
                if (passesKey) {
                    member[passesKey].forEach((card, cIdx) => {
                        const cardPkgId = card.packageId || card.pkgId || '';
                        const rawCardName = String(card.packageName || card.name || card.title || "").trim();

                        // 🎯 核心技巧：將次卡名稱入面的括號及單價（例如 " (12)"）過濾掉，還原出純淨嘅次卡本名！
                        const cleanCardName = rawCardName.replace(/\s*\([^)]*\)/g, "").trim();

                        let isMatched = false;

                        // 軌道一：ID 嚴格匹配
                        if (cardPkgId && cardPkgId === currentPkgId) {
                            isMatched = true;
                        } 
                        // 軌道二：嚴格精確匹配（去除括號單價後的純本名必須 100% 相同！）
                        else if (!cardPkgId && cleanOldName && cleanCardName) {
                            if (cleanCardName === cleanOldName) {
                                isMatched = true;
                            }
                        }

                        if (isMatched) {
                            card.packageName = newName; // 同步更新為新套餐名（畫面若需要帶括號單價，可以保持你原有的渲染邏輯）
                            card.packageId = currentPkgId; // 順便穩穩寫入 ID
                            matchCount++;
                            hasUpdated = true;
                        }
                    });
                }
            });

            if (hasUpdated) {
                localStorage.setItem("beadcafe_members", JSON.stringify(members));
            }
        } catch (e) {
            console.error("更新會員次卡關聯出錯：", e);
        }

        saveAllToStorage();
        renderPackages();
        closeModal();
    };
}
// 套餐删除
function deletePackage(idx) {
    const pkg = packages[idx];
    if (!pkg) return;

    const targetPkgId = pkg.id || '';
    const targetPkgName = String(pkg.name || '').trim();
    
    let hasActiveCardsWithBalance = false;
    let holderCount = 0;

    try {
        let members = JSON.parse(localStorage.getItem("beadcafe_members")) || [];
        
        members.forEach(member => {
            const passesKey = ['purchasedPasses', 'passList', 'passes', 'packages'].find(key => Array.isArray(member[key]));
            if (passesKey) {
                member[passesKey].forEach(card => {
                    const cardPkgId = card.packageId || card.pkgId || '';
                    const rawCardName = String(card.packageName || card.name || card.title || '').trim();
                    const cleanCardName = rawCardName.replace(/\s*\([^)]*\)/g, "").trim();

                    // 1. 雙軌匹配：透過 ID 或名稱精準對應
                    let isMatched = false;
                    if (cardPkgId && targetPkgId && cardPkgId === targetPkgId) {
                        isMatched = true;
                    } else if (targetPkgName && (cleanCardName === targetPkgName || cleanCardName.includes(targetPkgName) || targetPkgName.includes(cleanCardName))) {
                        isMatched = true;
                    }

                    if (isMatched) {
                        // 2. 🛡️ 完美對齊系統標準的 remainCount 提取邏輯
                        const remainNum = Number(
                            card.remainCount !== undefined ? card.remainCount : 
                            (card.count !== undefined ? card.count : 
                            (card.remainingCount !== undefined ? card.remainingCount : 0))
                        );
                        
                        // 3. 只要剩餘次數大於 0，立刻鐵面無私攔截！
                        if (remainNum > 0) {
                            hasActiveCardsWithBalance = true;
                            holderCount++;
                        }
                    }
                });
            }
        });
    } catch (e) {
        console.error("檢查次卡剩餘次數失敗：", e);
    }

    // ❌ 核心防呆：只要有任何會員持有效次卡（>0次），絕對不允許刪除！
    if (hasActiveCardsWithBalance) {
        return alert(`❌ 無法刪除套餐【${targetPkgName}】！\n\n原因：系統檢測到有會員持有此套餐且「尚有剩餘次數」的次卡（共涉及 ${holderCount} 張）。必須等會員將剩餘次數用完後，方可刪除該套餐。`);
    }

    if(confirm("確定刪除此套餐？")) {
    // 刪除前，先把這筆舊的套餐物件數據存進 oldOpt 盒子裡！
        const oldOpt = packages[idx];
        
        packages.splice(idx, 1);
        saveAllToStorage();
        renderPackages();

        const countInput = document.getElementById("packageTableCount");
        if (countInput && countInput.value.trim() === "1") {
            countInput.value = "";
        }

        // 🎯 萬能回填一行搞定：傳入舊數據，並告訴它【輸入框ID】對應【數據庫欄位名】
        smartRollback(oldOpt, {
            "packageName": "name",
            "packageMinutes": "minutes",
            "packagePrice": "price",
            "packageTableCount": "table_count"
        });

        const passChk = document.getElementById("packageIsPass");
        if (passChk) {
            passChk.checked = !!oldOpt.is_pass;
        }
    }
}
// 加入正向计时
// 1. 初始化或切換正向計時開關狀態
function toggleStopwatchMode(checkbox) {
    const isEnabled = checkbox.checked;
    localStorage.setItem("beadcafe_stopwatch_mode", isEnabled ? "true" : "false");
    
    // 如果大廳有渲染下拉選單的函數（通常叫 renderPackageSelect 或類似），這裏可以直接呼叫它來即時更新下拉選單
    if (typeof updateLobbyPackageSelect === 'function') {
        updateLobbyPackageSelect();
    }
    console.log(`⏱️ 正向計時模式已：${isEnabled ? '開啟' : '關閉'}`);
}

// 2. 頁面載入時，自動同步開關的 UI 狀態
window.addEventListener('DOMContentLoaded', () => {
    const savedMode = localStorage.getItem("beadcafe_stopwatch_mode") === "true";
    const switchEl = document.getElementById("enableStopwatchMode");
    if (switchEl) {
        switchEl.checked = savedMode;
    }
});
//  0722增加产品进销存
// 加载资料
function renderProducts() {
    const tbody = document.getElementById("productsBody");
    if(!tbody) return;
    tbody.innerHTML = products.map((p, idx) => {

        const typeMap = {
            'retail': '🛒 零售',
            'internal': '💇‍♂️ 門店耗材',
            'both': '🔄 兩用'
        };
        const typeText = typeMap[p.type] || '🛒 零售';

        const stock = p.totalStock || 0;

        // 判斷停用狀態：如果停用，整行變灰 (opacity 0.5 + 灰色背景)
        const rowStyle = p.disabled ? 'background-color: #f1f5f9; opacity: 0.55;' : '';
        //  產品名稱旁邊加「已停用」紅色小標籤
        const disabledBadge = p.disabled ? ' <span style="background:#e11d48; color:white; font-size:10px; padding:2px 5px; border-radius:4px; vertical-align:middle; display:inline-block; font-weight:normal;">已停用</span>' : '';

        const deleteBtnHtml = p.disabled 
            ? '' 
            : `<button onclick="deleteProduct(${idx})" style="background:#ef4444; color:white; border:none; padding:4px 8px; border-radius:4px; cursor:pointer;">🗑️ 刪除</button>`;

        return `
            <tr style="${rowStyle}">
                <td><strong>${p.name}</strong>${disabledBadge}</td>
                <td>${typeText}</td>
                <td>${p.price}</td>
                <td>${stock}</td>
                <td>
                    <button onclick="openEditModal(${idx})" style="background:#0ea5e9; color:white; border:none; padding:4px 8px; border-radius:4px; cursor:pointer; margin-bottom:4px;">✏️ 修改</button>
                    ${deleteBtnHtml}
                </td>
            </tr>
        `;
    }).join("");
    if (typeof filterProductList === 'function') filterProductList();
}
// 加载资料 end
// 新增资料
function addProduct() {
    const name = document.getElementById("productName").value.trim();
    const priceInput = document.getElementById("productPrice").value;
    const price = parseFloat(priceInput);
    const type = document.getElementById("productType").value;

    if(!name || isNaN(price) || priceInput.trim() === "") return alert("請填寫完整產品資料！");

    const isExist = products.some(p => p.name === name);
    if(isExist) return alert("❌ 提示：此產品名稱已存在，請勿重複新增！");
    
    products.push({ id: 'P_' + Date.now(), name, type, price });
    saveAllToStorage();
    renderProducts();
    document.getElementById("productName").value = "";
    document.getElementById("productPrice").value = "";
    if (document.getElementById("productType")) document.getElementById("productType").value = "retail"; 
}
// 新增资料 end
// 删除资料
function deleteProduct(idx) {
    const p = products[idx];
    if(!p) return;

    // 庫存不等於 0，禁止刪除
    const currentStock = p.totalStock || 0;
    if (currentStock !== 0) {
        return alert(`❌ 無法刪除！【${p.name}】目前庫存為 ${currentStock}，請先將庫存清零！`);
    }

    // 檢查三大 LocalStorage 數據，判斷是否有任何歷史明細
    const productName = p.name;
    let hasHistory = false;

    // A. 檢查【銷售出庫】(sales_orders)
    const salesOrders = JSON.parse(localStorage.getItem("sales_orders")) || [];
    const hasSales = salesOrders.some(log => {
        const details = log.details || log.remark || '';
        return details.includes(productName);
    });

    // B. 檢查【進貨入庫】(inboundOrders)
    const inboundOrders = JSON.parse(localStorage.getItem("inboundOrders")) || [];
    const hasInbound = inboundOrders.some(inOrder => {
        if (Array.isArray(inOrder.items)) {
            return inOrder.items.some(i => (i.name === productName || i.productName === productName || i.title === productName));
        }
        const summary = typeof inOrder === 'string' ? inOrder : JSON.stringify(inOrder);
        return summary.includes(productName);
    });

    // C. 檢查【門店領用】(consumeOrders)
    const consumeOrders = JSON.parse(localStorage.getItem("consumeOrders")) || [];
    const hasConsume = consumeOrders.some(adj => {
        if (Array.isArray(adj.items)) {
            return adj.items.some(i => String(i.name || i.productName || '').trim() === productName.trim());
        }
        const detailsStr = String(adj.details || adj.summary || adj.remark || '');
        return detailsStr.includes(productName);
    });

    hasHistory = hasSales || hasInbound || hasConsume;

    // 🔴 如果有任何明細，就算庫存係 0 都嚴禁刪除！
    if (hasHistory) {
        return alert(`❌ 無法刪除！【${p.name}】已有歷史明細（銷售/進貨/領用）！\n\n💡 建議：請點擊「✏️ 修改」將產品設定為「🚫 停用」，以保護歷史報表數據正確。`);
    }

    // 通過檢查後執行刪除，並保留反填復原邏輯
    if(confirm(`確定要刪除【${p.name}】嗎？`)) {
        // 1. 備份舊資料（用於反填輸入框）
        const oldOpt = { ...products[idx], price: String(products[idx].price || '') };
        
        // 2. 移除產品並儲存
        products.splice(idx, 1);
        saveAllToStorage();
        renderProducts();

        // 3. 🎯 完整保留：反填資料回輸入框，方便誤刪後快速重建
        if (typeof smartRollback === 'function') {
            smartRollback(oldOpt, {
                "productName": "name",
                "productType": "type",
                "productPrice": "price"
            });
        }
        if (document.getElementById("productName")) document.getElementById("productName").value = oldOpt.name || '';
        if (document.getElementById("productType")) document.getElementById("productType").value = oldOpt.type || 'retail';
        if (document.getElementById("productPrice")) document.getElementById("productPrice").value = oldOpt.price || '';
    }
}
// 删除资料 end
// 0722新增筛选功能
let currentProdCategory = 'all';

// 1. 點擊按鈕切換類別
function setProductFilter(category, btnElement) {
    currentProdCategory = category;
    
    // 更新按鈕高亮樣式
    document.querySelectorAll('.prod-filter-btn').forEach(btn => {
        btn.style.background = '#ffffff';
        btn.style.color = '#334155';
        btn.style.borderColor = '#cbd5e1';
    });
    if (btnElement) {
        btnElement.style.background = '#2d7ef7';
        btnElement.style.color = '#ffffff';
        btnElement.style.borderColor = '#2d7ef7';
    }

    // 執行搜尋過濾
    filterProductList();
}

// 2. 雙重條件搜尋過濾（名稱 + 類別）
function filterProductList() {
    const keyword = document.getElementById('productSearchInput').value.trim().toLowerCase();
    const rows = document.querySelectorAll('#productsBody tr');

    rows.forEach(row => {
        const text = row.innerText.toLowerCase();
        
        // 判斷類別 (透過比對 tr 裡面嘅文字或者屬性)
        let matchCategory = true;
        if (currentProdCategory === 'retail') matchCategory = text.includes('零售') || text.includes('加購');
        else if (currentProdCategory === 'internal') matchCategory = text.includes('耗材') || text.includes('專用');
        else if (currentProdCategory === 'both') matchCategory = text.includes('兩用');

        // 判斷關鍵字
        const matchKeyword = (keyword === '' || text.includes(keyword));

        // 符合就顯示，唔符合就隱藏
        if (matchCategory && matchKeyword) {
            row.style.display = '';
        } else {
            row.style.display = 'none';
        }
    });
}
// 0722新增筛选功能 end
// 0730修改产品弹窗
function openEditModal(idx) {
    const p = products[idx];
    if (!p) return;

    document.getElementById('editProdIndex').value = idx;
    document.getElementById('editProdName').value = p.name || '';
    document.getElementById('editProdStock').value = p.totalStock || 0;
    document.getElementById('editProdPrice').value = p.price || 0;
    document.getElementById('editProdType').value = p.type || 'retail';

    // 更新停用掣狀態
    const disableBtn = document.getElementById('editProdDisableBtn');
    if (p.disabled) {
        disableBtn.innerText = "✅ 啟用產品";
        disableBtn.style.background = "#10b981";
    } else {
        disableBtn.innerText = "🚫 停用產品";
        disableBtn.style.background = "#e11d48";
    }

    document.getElementById('editProductModal').style.display = 'flex';
    document.body.style.overflow = 'hidden'; // 🔒 打開時鎖死背景滾動！
}

// 2. 關閉彈窗
function closeEditModal() {
    document.getElementById('editProductModal').style.display = 'none';
    document.body.style.overflow = ''; // 🔓 關閉時恢復背景滾動！
}

// 3. 儲存修改
function saveProductEdit() {
    const idx = document.getElementById('editProdIndex').value;
    if (idx === '' || !products[idx]) return;

    const newPrice = parseFloat(document.getElementById('editProdPrice').value);
    const newType = document.getElementById('editProdType').value;

    if (isNaN(newPrice) || newPrice < 0) return alert("❌ 請輸入有效的售價！");

    products[idx].price = newPrice;
    products[idx].type = newType;

    saveAllToStorage();
    renderProducts();
    closeEditModal();
    alert("✅ 產品修改已儲存！");
}

// 4. 停用 / 啟用切換
function toggleDisableProduct() {
    const idx = document.getElementById('editProdIndex').value;
    if (idx === '' || !products[idx]) return;

    products[idx].disabled = !products[idx].disabled;

    saveAllToStorage();
    renderProducts();
    closeEditModal();
    alert(products[idx].disabled ? "🚫 產品已停用" : "✅ 產品已重新啟用");
}
// 0730修改产品弹窗 end
//  0722增加产品进销存 end
document.addEventListener("DOMContentLoaded", () => {
    renderAll();
});

//  後台通用版 - 系統全功能统一初始化
document.addEventListener("DOMContentLoaded", () => {
    if (typeof renderAll === 'function') renderAll();
    if (typeof renderSystemLogs === 'function') renderSystemLogs();
    if (typeof initHistoryDateDropdown === 'function') initHistoryDateDropdown();
    if (typeof renderCustomPlatforms === 'function') renderCustomPlatforms();

    // 💡 智能接駁：確保立即備份按鈕 100% 綁定到 exportData 規則
    const backupBtn = document.getElementById("manualBackupBtn") || document.getElementById("backupBtn");
    if (backupBtn) {
        backupBtn.removeAttribute("onclick"); // 拔除舊的殘留 onclick
        backupBtn.addEventListener("click", exportData);
        console.log("🔗 ✅ 成功：後台手動備份按鈕已與前台萬能分流規則完美綁定！");
    }
});

// ===================================================================================
// 🎟️ 精準對接：團購/第三方平台維護核心邏輯 (與後台 HTML 完全綁定)
// ===================================================================================

// 1.  核心渲染：將 LocalStorage 裡的平台數據繪製到後台表格 #backendPlatformList 中
function renderCustomPlatforms() {
    const tbody = document.getElementById("backendPlatformList");
    if (!tbody) {
        console.log("❌ 找不到 backendPlatformList 元素！");
        return;
    }

    // 1. 讀取數據
    let currentPlatforms = [];
    try {
        currentPlatforms = JSON.parse(localStorage.getItem("pindou_custom_platforms"));
    } catch(e) {
        currentPlatforms = null;
    }

    // 💡 核心修復：如果 LocalStorage 為空、不是陣列、或者陣列長度為 0
    // 自動重新初始化預設平台，並立刻存回 LocalStorage！
    if (!currentPlatforms || !Array.isArray(currentPlatforms) || currentPlatforms.length === 0) {
        currentPlatforms = ["美团", "抖音", "大众点评"];
        localStorage.setItem("pindou_custom_platforms", JSON.stringify(currentPlatforms));
    }

    // 🎨 2. 畫出表格每一行
    tbody.innerHTML = currentPlatforms.map((platform, index) => {
        return `
            <tr style="border-bottom: 1px solid #e2e8f0;">
                <td style="padding: 10px; font-weight: bold; color: #334155; text-align: center;">${platform}</td>
                <td style="padding: 10px; text-align: center;">
                    <button class="btn-del" onclick="deleteCustomPlatform(${index})">
                        刪除
                    </button>
                </td>
            </tr>
        `;
    }).join('');
}

// 2.  按鈕點擊：對接 onclick="addPlatformFromBackend()"
function addPlatformFromBackend() {
    const inputEl = document.getElementById("backendNewPlatformInput");
    if (!inputEl) return;
    const newPlatformName = inputEl.value.trim();
    if (!newPlatformName) return alert("❌ 提示：平台名稱不能留空！");
    let currentPlatforms = JSON.parse(localStorage.getItem("pindou_custom_platforms")) || ["美团", "抖音", "大众点评"];
    if (currentPlatforms.includes(newPlatformName)) {
        return alert("❌ 提示：此平台名稱已存在，請勿重複添加！");
    }
    currentPlatforms.push(newPlatformName);
    localStorage.setItem("pindou_custom_platforms", JSON.stringify(currentPlatforms));
    //  核心就在這裡：添加成功後，必須立刻呼叫渲染函數，把數據畫到表格上！
    renderCustomPlatforms(); 
    inputEl.value = "";
    if (typeof initHistoryDateDropdown === 'function') initHistoryDateDropdown();
    alert(`🎉 成功添加平台：${newPlatformName}`);
}

// 3.  刪除動作：點擊表格內「刪除」按鈕時觸發
function deleteCustomPlatform(idx) {
    //  1. 核心修復：一進來必須先從 LocalStorage 讀取最新的平台陣列出來！
    let currentPlatforms = JSON.parse(localStorage.getItem("pindou_custom_platforms")) || ["美团", "抖音", "大众点评"];

    if(confirm("確定刪除此平台？")) {
        //  2. 核心修復：趁還沒刪除，先把這筆純文字平台名（例如 "美團"）存進 oldOpt
        const oldOpt = currentPlatforms[idx];

        // 執行刪除動作
        currentPlatforms.splice(idx, 1);
        
        //  3. 核心修復：必須精準儲存回平台的 LocalStorage 盒子
        localStorage.setItem("pindou_custom_platforms", JSON.stringify(currentPlatforms));
        
        //  4. 核心修復：必須呼叫平台自己的刷新函數，畫面才會即時拿走！
        renderCustomPlatforms();

        // 🎯 萬能回填：因為是純文字，冒號右邊直接填跟左邊對應的變數名（相容純文字機制）
        // 💡 提示："backendNewPlatformInput" 是你添加平台的輸入框 ID
        smartRollback(oldOpt, {
            "backendNewPlatformInput": "oldOpt"
        });
    }
}

// ================================================================= -->
// 會員等級維護大腦
let adminLevels = [];

// 1. 初始化讀取
function adminLoadLevels() {
    const saved = localStorage.getItem("beadcafe_levels");
    if (saved && saved !== "[]") {
        try { adminLevels = JSON.parse(saved); } catch(e) { adminLevels = []; }
    }
    
    if (!adminLevels || adminLevels.length === 0) {
        //  升級預設數據：加入 status: "active" 啟用狀態
        adminLevels = [
            { name: "普通积分會員", discount: 1.0, ratio: 1.0, status: "active" }
        ];
        localStorage.setItem("beadcafe_levels", JSON.stringify(adminLevels));
    }
    adminRenderLevels();
}

// 2. 渲染後台表格
function adminRenderLevels() {
    const tbody = document.getElementById("adminLevelTableBody");
    if (!tbody) return;
    tbody.innerHTML = "";
    
    adminLevels.forEach((l, index) => {
        // 確保舊數據升級時也有 status
        if (!l.status) l.status = "active";

        const disText = l.discount === 1 ? "無折扣 (100% 原價)" : `${(l.discount * 10).toFixed(1)} 折`;
        
        //  根據狀態顯示不同顏色的標籤
        const statusTag = l.status === "active" 
            ? `<span style="color:#2ecc71; background:#e8f8f0; padding:2px 6px; border-radius:4px; font-weight:bold; font-size:12px;">🟢 啟用中</span>`
            : `<span style="color:#94a3b8; background:#f1f5f9; padding:2px 6px; border-radius:4px; font-weight:bold; font-size:12px;">⚫ 已停用</span>`;

        //  根據狀態顯示「停用」或「啟用」按鈕
        const toggleBtnText = l.status === "active" ? "⏸️ 停用" : "▶️ 啟用";
        const toggleBtnColor = l.status === "active" ? "#64748b" : "#2ecc71";

        const tr = document.createElement("tr");
        tr.style.borderBottom = "1px solid #f1f5f9";
        // 如果被停用了，整行字稍微變灰，方便辨識
        if(l.status === "disabled") tr.style.opacity = "0.6";

        tr.innerHTML = `
            <td style="padding:10px; font-weight:bold; color:#334155;">${l.name}</td>
            <td style="padding:10px; color:#2563eb; font-weight:600;">${disText}</td>
            <td style="padding:10px; color:#e67e22; font-weight:600;">1 元現金 = ${l.ratio} 積分</td>
            <td style="padding:10px;">${statusTag}</td>
            <td style="padding:10px; text-align:center; display:flex; gap:5px; justify-content:center;">
                <button onclick="adminToggleLevelStatus(${index})" style="background:${toggleBtnColor}; color:#fff; border:none; padding:4px 6px; border-radius:4px; cursor:pointer; font-size:12px; font-weight:bold;">${toggleBtnText}</button>
                <button onclick="adminDeleteLevel(${index})" style="background:#ef4444; color:#fff; border:none; padding:4px 6px; border-radius:4px; cursor:pointer; font-size:12px;">🗑️ 刪除</button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

// 3. 後台新增等級
function adminAddLevel() {
    const name = document.getElementById("lvlName").value.trim();
    const discount = parseFloat(document.getElementById("lvlDiscount").value);
    const ratio = parseFloat(document.getElementById("lvlRatio").value);

    if (!name || isNaN(discount) || isNaN(ratio)) { alert("⚠️ 請完整填寫所有基礎設定欄位！"); return; }
    if (discount < 0.1 || discount > 1) { alert("⚠️ 折扣比例必須介於 0.1 至 1.0 之間！"); return; }
    if (ratio < 0) { alert("⚠️ 積分比例不能小於 0！"); return; }
    
    // 新增時，預設狀態就是 "active" 啟用
    adminLevels.push({ name, discount, ratio, status: "active" });
    localStorage.setItem("beadcafe_levels", JSON.stringify(adminLevels));
    
    document.getElementById("lvlName").value = "";
    document.getElementById("lvlDiscount").value = "";
    document.getElementById("lvlRatio").value = "";
    
    adminRenderLevels();
    alert(`🎉 成功新增等級【${name}】！`);
}

// 4.  核心安全鎖：後台點擊「刪除等級」（聯動檢查前台會員庫）
function adminDeleteLevel(index) {
    const oldOpt = adminLevels[index];
    if (!oldOpt) return;

    // 🔍 【關鍵檢查】去讀取前台真正的會員大名冊
    let localMembers = [];
    const savedMembers = localStorage.getItem("beadcafe_members");
    if (savedMembers) {
        try { localMembers = JSON.parse(savedMembers); } catch(e) { localMembers = []; }
    }

    //  檢查是否有任何會員目前正在使用這個等級的名字
    // 考慮到前後台名稱對接，直接比對 level 字符串（例如："🌟 黃金會員"）
    const isBeingUsed = localMembers.some(m => m.level === oldOpt.name);

    if (isBeingUsed) {
        // 🚨 情況 A：前台有會員用緊，絕對禁止刪除！強制轉為停用
        alert(`❌ 無法刪除！\n⚠️ 系統偵測到前台目前有會員正在使用【${oldOpt.name}】等級！\n\n🔒 為了數據安全，系統已自動將該等級改為【⚫ 已停用】狀態。\n（停用後，前台工作台將無法註冊此級別，但現有會員權益不受影響。）`);
        
        oldOpt.status = "disabled"; // 智能切換成停用
        localStorage.setItem("beadcafe_levels", JSON.stringify(adminLevels));
        adminRenderLevels();
        return; // 直接攔截攔斷，不執行刪除
    }

    // 🟢 情況 B：完全無人用，允許徹底連根拔起
    if (confirm(`⚠️ 確定要徹底刪除會員級別【${oldOpt.name}】嗎？\n（目前沒有任何會員使用此級別，刪除後不可恢復。）`)) {
        adminLevels.splice(index, 1);
        localStorage.setItem("beadcafe_levels", JSON.stringify(adminLevels));
        
        // 智能回填防錯藥
        if (typeof smartRollback === "function") {
            smartRollback(oldOpt, {
                "lvlName": "name",
                "lvlDiscount": "discount",
                "lvlRatio": "ratio"
            });
        }
        adminRenderLevels();
        alert(`🎉 該級別無人使用，已成功徹底刪除！`);
    }
}

// 5.  新增：手動切換啟用/停用按鈕
function adminToggleLevelStatus(index) {
    const l = adminLevels[index];
    if (!l) return;
    
    l.status = (l.status === "active") ? "disabled" : "active";
    localStorage.setItem("beadcafe_levels", JSON.stringify(adminLevels));
    adminRenderLevels();
}

document.addEventListener("DOMContentLoaded", adminLoadLevels);
// ================================================================= -->
/**
 * 智能回填分流器
 * @param {Object} oldData - 被刪除的舊數據物件 (例如：{ minutes: 30, price: 10 })
 * @param {Object} fieldMapping - 輸入框 ID 與 舊數據欄位名 的對應關係
 * * 範例：smartRollback(oldOpt, { "timeOptValue": "minutes", "timeOptPrice": "price" });
 */
function smartRollback(oldData, fieldMapping) {
    if (!oldData) return;

    const inputIds = Object.keys(fieldMapping);

    // 1.  核心防呆：檢查是不是所有的輸入框目前「全都是空的」
    const allEmpty = inputIds.every(id => {
        const el = document.getElementById(id);
        return el ? el.value.trim() === "" : true; 
    });

    // 2. 只有全空的時候，才進行智能回填
    if (allEmpty) {
        inputIds.forEach(id => {
            const el = document.getElementById(id);
            const dataKey = fieldMapping[id];
            
            if (el) {
                // 如果舊數據有這個欄位就拿欄位，沒有就直接拿舊數據本身（相容舊格式）
                const val = (oldData[dataKey] !== undefined) ? oldData[dataKey] : oldData;
                el.value = val;
            }
        });
    }
}
//增加后台寄存格仔嘅数量及编码==============================
// A. 後台頁面載入時，自動讀取並填入目前的櫃位設定
document.addEventListener("DOMContentLoaded", function() {
    const savedPrefix = localStorage.getItem("beadcafe_target_locker_prefix");
    const savedCount = localStorage.getItem("beadcafe_target_locker_count");
    const savedNoticeDays = localStorage.getItem("config_expiry_notice_days");
    const savedCheckHours = localStorage.getItem("config_expiry_check_hours");
    
    const prefixInput = document.getElementById("adminLockerPrefixInput");
    const countInput = document.getElementById("adminLockerCountInput");
    const noticeDaysInput = document.getElementById("adminExpiryNoticeDaysInput");
    const checkHoursInput = document.getElementById("adminExpiryCheckHoursInput");

    if (prefixInput) {
        prefixInput.value = savedPrefix ? savedPrefix : "A";
    }
    if (countInput) {
        countInput.value = savedCount ? parseInt(savedCount) : 12;
    }
    if (noticeDaysInput) {
        noticeDaysInput.value = (savedNoticeDays !== null && savedNoticeDays !== "") ? savedNoticeDays : 3;
    }
    if (checkHoursInput) {
        checkHoursInput.value = (savedCheckHours !== null && savedCheckHours !== "") ? savedCheckHours : 3;
    }
});

// B. 後台保存，同時寫入字頭和數量
window.saveAdminLockerCount = function() {
    const prefixInput = document.getElementById("adminLockerPrefixInput");
    const countInput = document.getElementById("adminLockerCountInput");
    const noticeDaysInput = document.getElementById("adminExpiryNoticeDaysInput");
    const checkHoursInput = document.getElementById("adminExpiryCheckHoursInput");
    if (!prefixInput || !countInput || !noticeDaysInput || !checkHoursInput) return;
    
    // 獲取並強制轉為大寫，去掉空格
    const targetPrefix = prefixInput.value.trim().toUpperCase() || "A";
    const targetValue = parseInt(countInput.value);
    const noticeDaysValue = noticeDaysInput.value.trim();
    const checkHoursValue = checkHoursInput.value.trim();

    if (isNaN(targetValue) || targetValue < 1) {
        alert("⚠️ 櫃位數量必須為大於 0 的有效整數！");
        return;
    }
    if (noticeDaysValue === "" || isNaN(noticeDaysValue) || parseInt(noticeDaysValue, 10) < 0) {
        alert("⚠️ 提前通知天數必須為大於或等於 0 的有效整數！");
        return;
    }
    if (checkHoursValue === "" || isNaN(checkHoursValue) || parseFloat(checkHoursValue) <= 0) {
        alert("⚠️ 巡檢間隔必須為大於 0 的有效數字！");
        return;
    }
    
    const finalNoticeDays = parseInt(noticeDaysValue, 10);
    const finalCheckHours = parseFloat(checkHoursValue);

    // 寫入 LocalStorage
    localStorage.setItem("beadcafe_target_locker_prefix", targetPrefix);
    localStorage.setItem("beadcafe_target_locker_count", targetValue);
    localStorage.setItem("config_expiry_notice_days", finalNoticeDays.toString());
    localStorage.setItem("config_expiry_check_hours", finalCheckHours.toString());

    if (typeof logAction === 'function') {
        logAction(
            "系統後台", 
            "⚙️ 修改櫃位設定", 
            `修改設定為：字頭[${targetPrefix}], 總數[${targetValue}]個 | 提醒[${finalNoticeDays}天], 巡檢[${finalCheckHours}小時]`
        );
    }
    
    const formattedMax = targetValue < 10 ? '0' + targetValue : targetValue;
    alert(`🎉 設定儲存成功！\n` +
          `📦 櫃位已設定為：${targetPrefix}-01 至 ${targetPrefix}-${formattedMax}\n` +
          `🔔 到期提醒設定：提前 ${finalNoticeDays} 天提醒，每 ${finalCheckHours} 小時自動巡檢。\n\n` +
          `前台將進行無損補齊或縮容！`);
          
    // 即時觸發一次前台更新檢測（如有引入檢測函數）
    if (typeof checkAndShowExpiryToast === 'function') {
        checkAndShowExpiryToast();
    }
};
//增加后台对寄存格仔嘅数量及编码   end==============================

// 支出类别设置
function renderAdminExpenseCategories() {
    const listContainer = document.getElementById("adminExpCategoryList");
    if (!listContainer) return;

    const categories = getExpenseCategories();
    const disabledList = JSON.parse(localStorage.getItem("DISABLED_EXPENSE_CATEGORIES") || "[]");

    if (categories.length === 0) {
        listContainer.innerHTML = `<div style="grid-column: 1 / -1; text-align:center; padding:24px; color:#94a3b8; font-size:13px; background:#f8fafc; border-radius:8px;">暫無支出類別，請點擊「➕ 新增類別」。</div>`;
        return;
    }

    listContainer.innerHTML = categories.map((cat, index) => {
        const isDisabled = disabledList.includes(cat);
        return `
            <div style="display: flex; justify-content: space-between; align-items: center; background: ${isDisabled ? '#f1f5f9' : '#f8fafc'}; padding: 10px 12px; border-radius: 8px; border: 1px solid #e2e8f0; gap: 8px; box-sizing: border-box; width: 100%; min-width: 0; opacity: ${isDisabled ? 0.6 : 1};">
                <span style="font-weight: bold; color: #1e293b; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 1;">
                    ${cat} ${isDisabled ? '<small style="color:#ef4444; font-weight:normal;">(已停用)</small>' : ''}
                </span>
                
                ${isDisabled ? `
                    <button onclick="toggleEnableCategory('${cat}')" style="width: auto !important; max-width: fit-content; background: #f0fdf4; color: #16a34a; border: 1px solid #bbf7d0; padding: 5px 10px; border-radius: 6px; font-size: 12px; font-weight: bold; cursor: pointer; white-space: nowrap;">
                        🔄 恢復啟用
                    </button>
                ` : `
                    <button onclick="deleteExpenseCategoryInAdmin(${index})" style="width: auto !important; max-width: fit-content; background: #fef2f2; color: #ef4444; border: 1px solid #fecaca; padding: 5px 10px; border-radius: 6px; font-size: 12px; font-weight: bold; cursor: pointer; white-space: nowrap;">
                        🗑️ 刪除/停用
                    </button>
                `}
            </div>
        `;
    }).join('');
}

// 恢復啟用類別
function toggleEnableCategory(catName) {
    let disabledList = JSON.parse(localStorage.getItem("DISABLED_EXPENSE_CATEGORIES") || "[]");
    disabledList = disabledList.filter(item => item !== catName);
    localStorage.setItem("DISABLED_EXPENSE_CATEGORIES", JSON.stringify(disabledList));
    renderAdminExpenseCategories();
}

// 1. 預設支出類別
const DEFAULT_EXP_CATEGORIES = [
    "房租月租",
    "水電物業",
    "雜項支出"
];

// 2. 獲取 LocalStorage 類別數據
function getExpenseCategories() {
    try {
        const stored = localStorage.getItem("SHOP_EXPENSE_CATEGORIES");
        if (!stored) {
            localStorage.setItem("SHOP_EXPENSE_CATEGORIES", JSON.stringify(DEFAULT_EXP_CATEGORIES));
            return DEFAULT_EXP_CATEGORIES;
        }
        return JSON.parse(stored);
    } catch (e) {
        console.error("讀取支出類別失敗:", e);
        return DEFAULT_EXP_CATEGORIES;
    }
}

// 3. 後台新增類別 (點擊「➕ 新增類別」按鈕觸發)
function addExpenseCategoryInAdmin() {
    const newCat = prompt("請輸入新的支出類別名稱");
    
    // 如果用戶取消或輸入空白，直接返回
    if (!newCat || newCat.trim() === "") return;

    const trimmed = newCat.trim();
    const categories = getExpenseCategories();

    // 檢查是否重複
    if (categories.includes(trimmed)) {
        alert("該支出類別已存在！");
        return;
    }

    // 寫入數據並更新
    categories.push(trimmed);
    localStorage.setItem("SHOP_EXPENSE_CATEGORIES", JSON.stringify(categories));

    // 即時重新繪製後台清單
    renderAdminExpenseCategories();
}

// 4. 後台刪除類別
// 後台：停用/刪除類別邏輯
function deleteExpenseCategoryInAdmin(index) {
    const categories = getExpenseCategories();
    const catName = categories[index];
    if (!catName) return;

    // 1. 讀取歷史單據
    let expenses = [];
    try {
        const storedExpenses = localStorage.getItem("SHOP_EXPENSES");
        if (storedExpenses) expenses = JSON.parse(storedExpenses);
    } catch (e) {}

    const usedCount = expenses.filter(item => item.category === catName || item.expCategory === catName).length;

    // 2. 如果有舊單據用到，改為「停用」
    if (usedCount > 0) {
        if (confirm(`類別「${catName}」已有 ${usedCount} 筆歷史單據使用中。\n\n點擊「確定」將此類別【停用】（舊單據保留，新單據不再顯示）。`)) {
            // 讀取已停用名單
            let disabledList = JSON.parse(localStorage.getItem("DISABLED_EXPENSE_CATEGORIES") || "[]");
            if (!disabledList.includes(catName)) {
                disabledList.push(catName);
                localStorage.setItem("DISABLED_EXPENSE_CATEGORIES", JSON.stringify(disabledList));
            }
            renderAdminExpenseCategories();
        }
        return;
    }

    // 3. 完全冇單據用過，直接物理刪除
    if (confirm(`確定要永久刪除類別「${catName}」嗎？`)) {
        categories.splice(index, 1);
        localStorage.setItem("SHOP_EXPENSE_CATEGORIES", JSON.stringify(categories));
        renderAdminExpenseCategories();
    }
}
// 支出类别设置 end

// 套餐智能自动补id
let isPackagesIdChecked = false;

function ensurePackagesHaveId() {
    // 如果已經檢查過，直接秒速跳過
    if (isPackagesIdChecked) return; 

    let hasChanges = false;
    packages.forEach((pkg, index) => {
        // 如果舊套餐冇 id，自動幫佢補一個純英文數字嘅安全 ID
        if (!pkg.id) {
            pkg.id = `pkg_legacy_${index}_${Date.now()}`;
            hasChanges = true;
        }
    });

    // 如果有幫舊套餐補咗 ID，就立刻寫返入 LocalStorage 儲存
    if (hasChanges) {
        saveAllToStorage();
        console.log("💡 [系統提示] 已成功為歷史舊套餐自動補齊專屬純英文 ID！");
    }

    // 標記為已檢查
    isPackagesIdChecked = true;
}
// 套餐智能自动补id end

// 启用卡片模式
// 1. 初始化或切換「平板卡片模式」開關狀態
function toggleCardGridView(checkbox) {
    const isEnabled = checkbox.checked;
    localStorage.setItem("beadcafe_card_grid_mode", isEnabled ? "true" : "false");
    
    // 如果平板卡片模式的初始化函數已經存在，直接呼叫它
    if (typeof initTabletCardMode === 'function') {
        initTabletCardMode(isEnabled);
    }
    
    console.log(`💳 平板卡片模式已：${isEnabled ? '開啟' : '關閉'}`);
}

// 2. 頁面載入時，自動同步「平板卡片模式」開關的 UI 狀態
window.addEventListener('DOMContentLoaded', () => {
    const savedMode = localStorage.getItem("beadcafe_card_grid_mode") === "true";
    const switchEl = document.getElementById("enableCardGridView"); // 確保你的 checkbox id 是這個
    if (switchEl) {
        switchEl.checked = savedMode;
    }
});
// 启用卡片模式 end