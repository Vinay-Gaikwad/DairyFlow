
// The original page used inline handlers. Keep those actions delegated so the
// packaged page can run with script-src-attr disabled.
(() => {
    const eventNames = ['click', 'change', 'submit', 'input', 'keyup'];

    function parseHandlerArgument(source, event, element) {
        const argument = source.trim();
        if (argument === 'event') return event;
        if (argument === 'this') return element;
        if (argument === 'this.value') return element.value;
        if (argument === 'this.checked') return element.checked;
        if (argument === 'true') return true;
        if (argument === 'false') return false;
        if (argument === 'null') return null;
        if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(argument)) return Number(argument);
        if ((argument.startsWith("'") && argument.endsWith("'"))
            || (argument.startsWith('"') && argument.endsWith('"'))) {
            return argument.slice(1, -1).replace(/\\([\\"'])/g, '$1');
        }
        throw new Error(`Unsupported frontend action argument: ${argument}`);
    }

    function runHandler(source, event, element) {
        const privilegedActions = new Set([
            'switchAdminSubTab', 'switchLoanSubTab', 'switchSavingsSubTab', 'saveNewLoan', 'saveLoan', 'saveLoanRecovery',
            'saveSavingsRateSetting', 'saveRateMasterSettings', 'saveQuickShiftSaleRates', 'generateBillingData', 'markBillPaid', 'prepareAndPrintBillingData', 'printIndividualLoanA4Statement', 'calculateBonusAll',
            'exportLoanSummaryPdf', 'exportBonusPdf', 'exportIndividualSavingsPdf', 'exportTotalSavingsPdf', 'createDairyUser', 'editDairyUser', 'saveDairyUserEdit', 'deleteDairyUser', 'createFinancialYear',
            'createInitialFinancialYear', 'switchFinancialYear',
            'exportDairyReportPdf', 'generateDairyReport', 'saveWholeDairySale', 'markWholeSalePaid',
            'exportWholeDairyPdfById', 'saveWholeBuyer', 'openWholeBuyerModal', 'exportIndividualLoanPdf',
        ]);
        if (!window.gayatriIsAdmin && privilegedActions.has(source.trim().split('(')[0])) {
            window.showToast?.('या विभागासाठी प्रशासक प्रवेश आवश्यक आहे.', 'danger');
            return;
        }
        for (const statement of source.split(';').map((item) => item.trim()).filter(Boolean)) {
            if (statement === 'event.preventDefault()') {
                event.preventDefault();
                continue;
            }
            const match = statement.match(/^([A-Za-z_$][\w$]*)\s*\((.*)\)$/);
            if (!match) throw new Error(`Unsupported frontend action: ${statement}`);
            const handler = window[match[1]];
            if (typeof handler !== 'function') throw new Error(`Unknown frontend action: ${match[1]}`);
            const args = match[2].trim()
                ? match[2].split(',').map((argument) => parseHandlerArgument(argument, event, element))
                : [];
            handler.apply(element, args);
        }
    }

    for (const eventName of eventNames) {
        document.addEventListener(eventName, (event) => {
            const target = event.target instanceof Element
                ? event.target.closest(`[data-on${eventName}]`)
                : null;
            if (!target) return;
            if (eventName === 'submit') event.preventDefault();
            try {
                runHandler(target.getAttribute(`data-on${eventName}`) || '', event, target);
            } catch (error) {
                console.error('Dairy action failed', error);
            }
        });
    }
})();

        const STORAGE_KEY_FARMERS = 'gayatri_farmers_data';
        const STORAGE_KEY_COLLECTIONS = 'gayatri_collections_data';
        const STORAGE_KEY_LOANS = 'gayatri_loans_data';
        const STORAGE_KEY_SALES = 'gayatri_sales_data';
        const STORAGE_KEY_RATES = 'gayatri_rates_data';
        const STORAGE_KEY_BILLING_PAID = 'gayatri_billing_paid_data';
        const STORAGE_KEY_SAVINGS_RATE = 'gayatri_savings_rate_config';

        const STORAGE_KEY_SALE_CUSTOMERS = 'gayatri_sale_customers_data';
        const STORAGE_KEY_CUST_TRANSACTIONS = 'gayatri_cust_transactions_data';
        const STORAGE_KEY_WHOLE_DAIRY_SALES = 'gayatri_whole_dairy_sales_data';
        const STORAGE_KEY_EXPENSES = 'gayatri_expenses_data';
        const STORAGE_KEY_WHOLE_DAIRY_PARTNERS = 'gayatri_whole_dairy_partners_data';
        const STORAGE_KEY_BALANCE_SHEET_OPENING = 'gayatri_balance_sheet_opening_data';

        let farmers = [];
        let collections = [];
        let pendingCollectionDeleteId = null;
        let pendingRecordDeleteAction = null;
        let loans = [];
        let sales = [];
        let saleCustomers = [];
        let custTransactions = [];
        let wholeDairySales = [];
        let wholeDairyPartners = [];
        let expenses = [];
        let billingPaidStatus = {};
        let savingsRateConfig = 1.0;
        let ratesConfig = {
            cow: { baseFat: 3.5, baseSnf: 8.5, baseRate: 35.0, diffMult: 0.30 },
            buff: { baseFat: 6.0, baseSnf: 9.0, baseRate: 50.0, diffMult: 0.50 }
        };
        let saleRatesConfig = { cow: 55.0, buff: 75.0 };
        let rateVersions = [];
        let rateChartDrafts = { cow: null, buff: null };
        let rateChartPages = { cow: 0, buff: 0 };
        let bonusSummaryCache = [];
        let individualCustomerReportCache = null;
        let liveClockStarted = false;
        let saleCustomerDropdownSignature = '';

        let currentLanguage = 'mr';
        let currentShift = 'सकाळ';
        let dairyFormDefaultsInitialized = false;

        const BUFFALO_PHOTO_RATE_VALUES = [
            41.3, 42.3, 43.3, 44.3, 45.3, 46.3, 47.3, 48.3, 49.3, 50.3,
            51.3, 52.3, 53.3, 54.3, 55.3, 56.3, 56.6, 56.9, 57.2, 57.5,
            57.8, 60.0, 60.5, 61.0, 61.5, 62.0, 62.5, 63.0, 63.5, 64.0,
            64.5, 65.0, 65.5, 66.0, 66.5, 67.0, 67.4, 67.8, 68.2, 68.6,
            69.0, 69.4, 69.8, 70.2, 70.6, 71.0, 71.4, 71.8, 72.2, 72.6,
            73.0, 73.4, 73.8, 74.2, 74.6, 75.0, 75.4, 75.8, 76.2, 76.6,
            77.0, 77.6, 78.1, 78.7, 79.3, 79.9, 80.9, 81.9, 82.9, 83.9,
            84.9, 85.9, 86.9, 87.9, 88.9, 89.9, 90.9, 91.9, 92.9, 93.9,
            94.9,
        ];
        const COW_PHOTO_RATE_VALUES = [
            27.5, 28.5, 29.5, 30.5, 31.5, 32.5, 33.5, 34.5, 35.5, 36.5,
            37.5, 37.8, 38.1, 38.4, 38.7, 39.0, 39.3, 39.6, 39.9, 40.2,
            40.5, 40.8, 41.1, 41.4, 41.7, 42.5, 42.8, 43.1, 43.4, 43.7,
            44.0, 44.3, 44.6, 44.9, 45.2, 45.5,
        ];

        const translations = {
            mr: {
                app_title: "गायत्री दूध संकलन",
                tab_collection: "दूध संकलन",
                tab_farmers: "उत्पादक यादी",
                tab_sale_customers: "दूध विक्री ग्राहक",
                tab_reports: "अहवाल",
                tab_admin: "प्रशासक नियंत्रण (Admin)"
            },
            en: {
                app_title: "Gayatri Dudh Sankalen",
                tab_collection: "Milk Collection",
                tab_farmers: "Farmer Directory",
                tab_sale_customers: "Milk Sale Customer",
                tab_reports: "Reports",
                tab_admin: "Admin"
            }
        };

        window.renderAllDairyData = function() {
            if (!dairyFormDefaultsInitialized) autoDetectShift();
            updateDateDisplay();
            startLiveClock();
            populateFinancialYearSelect(window.gayatriFinancialYears || []);

            if (!dairyFormDefaultsInitialized) {
                const collectionDate = document.getElementById('collection-date');
                if (collectionDate) {
                    collectionDate.value = localDateIso(new Date());
                    collectionDate.max = collectionDate.value;
                }
                setDefaultReportDates();
                setDefaultRateDates();
                selectMilkType('म्हैस');
                selectRegisterSaleRate();
                selectWalkinSaleRate();
                dairyFormDefaultsInitialized = true;
            }

            const activeTab = document.querySelector('.tab-content:not(.hidden)')?.id?.replace('tab-content-', '');
            if (activeTab === 'milk-collection') {
                renderRecentCollections();
                renderDailySummary();
                renderSalesLog();
                populateSaleCustomerDropdowns();
            } else if (activeTab === 'farmer-directory') {
                renderFarmersTable();
            } else if (activeTab === 'sale-customers') {
                recalculateSaleCustomerYearTotals();
                const activeSubtab = document.querySelector('.cust-sale-subcontent:not(.hidden)')?.id;
                if (activeSubtab === 'cust-subcontent-register-customer') renderSaleCustomersTable();
                else if (activeSubtab === 'cust-subcontent-individual-sale') {
                    populateSaleCustomerDropdowns();
                    renderIndividualCustomerReport();
                } else if (activeSubtab === 'cust-subcontent-whole-dairy-sale') {
                    populateWholeDairyPartners();
                    renderWholeDairyReport();
                    renderMilkStock();
                }
            } else if (activeTab === 'daily-expenditure') {
                renderExpenseLog();
            } else if (activeTab === 'admin') {
                populateFarmerDropdowns();
                const activeAdminTab = document.querySelector('.admin-subcontent:not(.hidden)')?.id;
                if (activeAdminTab === 'admin-subcontent-billing') generateBillingData();
                else if (activeAdminTab === 'admin-subcontent-loans') {
                    const activeLoanTab = document.querySelector('.loan-subtab-content:not(.hidden)')?.id;
                    if (activeLoanTab === 'loan-subtab-content-individual-loan') renderIndividualLoanDetails();
                    else if (activeLoanTab === 'loan-subtab-content-loan-statement') renderIndividualLoanStatement();
                    else if (activeLoanTab === 'loan-subtab-content-loan-summary') renderOverallLoanSummary();
                } else if (activeAdminTab === 'admin-subcontent-savings') {
                    const activeSavingsTab = document.querySelector('.savings-subcontent:not(.hidden)')?.id;
                    if (activeSavingsTab === 'savings-subcontent-individual-savings') renderIndividualSavingsDetails();
                    else if (activeSavingsTab === 'savings-subcontent-total-savings') renderTotalSavingsSummary();
                } else if (activeAdminTab === 'admin-subcontent-bonus') calculateBonusAll();
                else if (activeAdminTab === 'admin-subcontent-ratemaster') renderRateMatrix();
                else if (activeAdminTab === 'admin-subcontent-settings') renderDairyUserList();
            }

            renderComprehensiveReport();
        };

        function startLiveClock() {
            if (liveClockStarted) return;
            liveClockStarted = true;
            setInterval(() => {
                const now = new Date();
                const timeString = now.toLocaleTimeString('en-US', { hour12: true });
                const timeElem = document.getElementById('current-time-text');
                if (timeElem) timeElem.innerText = timeString;
            }, 1000);
        }

        function loadAllDataFromStorage() {
            farmers = readStoredJson(STORAGE_KEY_FARMERS, []);
            collections = readStoredJson(STORAGE_KEY_COLLECTIONS, []);
            loans = readStoredJson(STORAGE_KEY_LOANS, []);
            sales = readStoredJson(STORAGE_KEY_SALES, []);
            const savedRates = readStoredJson(STORAGE_KEY_RATES, {});
            ratesConfig = {
                ...ratesConfig,
                ...savedRates,
                cow: { ...ratesConfig.cow, ...(savedRates.cow || {}) },
                buff: { ...ratesConfig.buff, ...(savedRates.buff || {}) },
            };
            saleRatesConfig = {
                cow: Number(savedRates.saleRates?.cow ?? savedRates.cow?.sellingRate ?? saleRatesConfig.cow) || 55,
                buff: Number(savedRates.saleRates?.buff ?? savedRates.buff?.sellingRate ?? saleRatesConfig.buff) || 75,
            };
            rateVersions = Array.isArray(savedRates.versions) ? savedRates.versions : [];
            if (!rateVersions.length) {
                rateVersions = [{
                    id: 'legacy-rate-baseline',
                    effectiveDate: '0001-01-01',
                    createdDate: '',
                    cow: { ...ratesConfig.cow },
                    buff: { ...ratesConfig.buff },
                    legacy: true,
                }];
            }
            rateChartDrafts = { cow: null, buff: null };
            rateChartPages = { cow: 0, buff: 0 };
            delete ratesConfig.saleRates;
            delete ratesConfig.versions;
            delete ratesConfig.cow.sellingRate;
            delete ratesConfig.buff.sellingRate;
            billingPaidStatus = readStoredJson(STORAGE_KEY_BILLING_PAID, {});
            if (localStorage.getItem(STORAGE_KEY_SAVINGS_RATE)) {
                savingsRateConfig = parseFloat(localStorage.getItem(STORAGE_KEY_SAVINGS_RATE)) || 1.0;
            }
            saleCustomers = readStoredJson(STORAGE_KEY_SALE_CUSTOMERS, []);
            custTransactions = readStoredJson(STORAGE_KEY_CUST_TRANSACTIONS, []);
            wholeDairySales = readStoredJson(STORAGE_KEY_WHOLE_DAIRY_SALES, []);
            wholeDairyPartners = readStoredJson(STORAGE_KEY_WHOLE_DAIRY_PARTNERS, []);
            expenses = readStoredJson(STORAGE_KEY_EXPENSES, []);

            const firstConfiguredRateDate = rateVersions.filter((version) => !version.legacy && version.effectiveDate)
                .map((version) => version.effectiveDate).sort()[0];
            if (firstConfiguredRateDate && recalculateCollectionsForRateChange(firstConfiguredRateDate)) {
                localStorage.setItem(STORAGE_KEY_COLLECTIONS, JSON.stringify(collections));
            }

            const savingsInput = document.getElementById('savings-rate-per-liter-input');
            if (savingsInput && document.activeElement !== savingsInput) savingsInput.value = savingsRateConfig;
        }

        function readStoredJson(key, fallback) {
            try {
                const value = localStorage.getItem(key);
                return value == null ? fallback : JSON.parse(value);
            } catch (error) {
                console.error('Stored dairy data could not be read', key, error);
                return fallback;
            }
        }

        function recalculateSaleCustomerYearTotals() {
            const totalsByCustomer = new Map();
            for (const sale of sales) {
                if (sale.saleCategory !== 'रजिस्टर ग्राहक') continue;
                const code = Number(sale.customerCode ?? String(sale.buyerName || '').split(' - ')[0]);
                if (!Number.isFinite(code)) continue;
                const totals = totalsByCustomer.get(code) || { purchased: 0, cashPaid: 0, billPayments: 0 };
                const amount = Number(sale.total || 0);
                totals.purchased += amount;
                if (sale.payMode !== 'Credit') totals.cashPaid += amount;
                totalsByCustomer.set(code, totals);
            }
            for (const transaction of custTransactions) {
                if (transaction.type !== 'बिल जमा') continue;
                const code = Number(transaction.custCode);
                if (!Number.isFinite(code)) continue;
                const totals = totalsByCustomer.get(code) || { purchased: 0, cashPaid: 0, billPayments: 0 };
                totals.billPayments += Number(transaction.amount || 0);
                totalsByCustomer.set(code, totals);
            }
            let changed = false;
            saleCustomers.forEach((customer) => {
                const totals = totalsByCustomer.get(Number(customer.code)) || { purchased: 0, cashPaid: 0, billPayments: 0 };
                const purchased = totals.purchased;
                const paid = totals.cashPaid + totals.billPayments;
                if (Number(customer.totalPurchased || 0) !== purchased || Number(customer.paidBill || 0) !== paid) changed = true;
                customer.totalPurchased = purchased;
                customer.paidBill = paid;
            });
            if (changed) localStorage.setItem(STORAGE_KEY_SALE_CUSTOMERS, JSON.stringify(saleCustomers));
        }

        function aggregateCollectionsByFarmer(records = collections) {
            const totals = new Map();
            for (const collection of records) {
                const key = String(collection.farmerCode);
                const total = totals.get(key) || { records: [], liters: 0, gross: 0, savings: 0, loanDeduction: 0 };
                total.records.push(collection);
                total.liters += Number(collection.liters || 0);
                total.gross += Number(collection.gross || 0);
                total.savings += Number(collection.savingsDed || 0);
                total.loanDeduction += Number(collection.loanDed || 0);
                totals.set(key, total);
            }
            return totals;
        }

        function aggregateLoansByFarmer() {
            const totals = new Map();
            for (const loan of loans) {
                const key = String(loan.farmerCode);
                const total = totals.get(key) || { given: 0, recovered: 0 };
                if (loan.type === 'वाटप' || loan.type === 'वर्षारंभ शिल्लक') total.given += Number(loan.amount || 0);
                else total.recovered += Number(loan.amount || 0);
                totals.set(key, total);
            }
            return totals;
        }

        function autoDetectShift() {
            const hour = new Date().getHours();
            currentShift = (hour >= 12 && hour < 23) ? 'संध्याकाळ' : 'सकाळ';
            document.getElementById('header-shift-select').value = currentShift;
            updateShiftBadges();
        }

        function changeShift(shiftVal) {
            if (currentShift !== shiftVal && document.getElementById('editing-collection-id')?.value) {
                resetMilkCollectionEntryForm();
            }
            currentShift = shiftVal;
            updateShiftBadges();
            renderRecentCollections();
            renderDailySummary();
            renderMilkStock();
        }

        function updateShiftBadges() {
            document.getElementById('entry-shift-badge').innerText = currentShift + ' सत्र';
            document.getElementById('summary-shift-name').innerText = currentShift;
        }

        function updateDateDisplay() {
            document.getElementById('current-date-text').innerText = new Date().toLocaleDateString('en-GB');
        }

        function setLanguage(lang) {
            currentLanguage = lang;
            const dict = translations[lang] || translations['mr'];
            document.querySelectorAll('[data-key]').forEach(el => {
                const key = el.getAttribute('data-key');
                if (dict[key]) el.innerText = dict[key];
            });
            document.title = dict.app_title;
        }

        (() => {
            const nav = document.getElementById('primary-nav');
            const triggers = [
                document.getElementById('desktop-menu-trigger'),
                document.getElementById('desktop-header-menu-trigger'),
            ].filter(Boolean);
            const panel = document.getElementById('primary-menu-panel');
            const header = document.querySelector('header');
            if (!nav || !triggers.length || !panel) return;

            const desktopShell = window.location.protocol === 'gayatri:'
                || new URLSearchParams(window.location.search).get('desktopShell') === '1';
            document.body.classList.toggle('desktop-shell', desktopShell);

            const desktop = window.matchMedia('(min-width: 1024px)');
            const setOpen = (open) => {
                const isOpen = Boolean(open);
                nav.dataset.open = String(isOpen);
                triggers.forEach(trigger => trigger.setAttribute('aria-expanded', String(isOpen)));
                panel.setAttribute('aria-hidden', String(!isOpen));
            };
            const updateStickyPosition = () => {
                if (header) nav.style.top = `${Math.ceil(header.getBoundingClientRect().height)}px`;
            };
            nav.addEventListener('pointerenter', () => { if (desktop.matches) setOpen(true); });
            nav.addEventListener('pointerleave', () => { if (desktop.matches) setOpen(false); });
            nav.addEventListener('focusin', () => { if (desktop.matches) setOpen(true); });
            nav.addEventListener('focusout', (event) => {
                if (desktop.matches && !nav.contains(event.relatedTarget)) setOpen(false);
            });
            triggers.forEach(trigger => trigger.addEventListener('click', () => setOpen(nav.dataset.open !== 'true')));
            nav.addEventListener('click', (event) => {
                if (event.target instanceof Element && event.target.closest('.tab-btn')) setOpen(false);
            });
            desktop.addEventListener('change', () => setOpen(false));
            window.closeDesktopNavigationMenu = () => setOpen(false);
            updateStickyPosition();
            if (header && 'ResizeObserver' in window) new ResizeObserver(updateStickyPosition).observe(header);
            window.addEventListener('resize', updateStickyPosition);
            setOpen(false);
        })();

        function switchTab(tabId) {
            if (!window.gayatriIsAdmin && ['admin', 'reports'].includes(tabId)) return showToast('या विभागासाठी प्रशासक प्रवेश आवश्यक आहे.', 'danger');
            window.closeDesktopNavigationMenu?.();
            const panel = document.getElementById('tab-content-' + tabId);
            const button = document.getElementById('tab-btn-' + tabId);
            if (!panel || !button) {
                console.error('Dairy section is missing from the current frontend:', tabId);
                return showToast('विभाग उघडता आला नाही. कृपया अ‍ॅप अपडेट करा.', 'danger');
            }
            document.querySelectorAll('.tab-content').forEach(el => el.classList.add('hidden'));
            document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active', 'bg-teal-800'));

            panel.classList.remove('hidden');
            button.classList.add('active', 'bg-teal-800');

            if (tabId === 'admin') {
                switchAdminSubTab('billing');
            } else if (tabId === 'farmer-directory') {
                renderFarmersTable();
            } else if (tabId === 'sale-customers') {
                recalculateSaleCustomerYearTotals();
                switchCustomerSaleTab('register-customer');
            } else if (tabId === 'reports') {
                renderReportOverview();
            } else if (tabId === 'daily-expenditure') {
                renderExpenseLog();
            }
        }

        function switchCustomerSaleTab(subTab) {
            if (!window.gayatriIsAdmin && subTab === 'whole-dairy-sale') return showToast('या विभागासाठी प्रशासक प्रवेश आवश्यक आहे.', 'danger');
            document.querySelectorAll('.cust-sale-subcontent').forEach(el => el.classList.add('hidden'));
            document.querySelectorAll('.cust-sale-subtab-btn').forEach(btn => {
                btn.className = "cust-sale-subtab-btn px-4 py-2 rounded-lg hover:bg-teal-700 text-teal-100 flex items-center space-x-2 transition";
            });

            document.getElementById('cust-subcontent-' + subTab).classList.remove('hidden');
            const activeBtn = document.getElementById('cust-subtab-btn-' + subTab);
            if (activeBtn) {
                activeBtn.className = "cust-sale-subtab-btn px-4 py-2 rounded-lg bg-teal-600 text-white shadow font-bold flex items-center space-x-2 transition";
            }

            if (subTab === 'register-customer') {
                renderSaleCustomersTable();
            } else if (subTab === 'individual-sale') {
                populateSaleCustomerDropdowns();
                renderIndividualCustomerReport();
            } else if (subTab === 'whole-dairy-sale') {
                populateWholeDairyPartners();
                renderWholeDairyReport();
                renderMilkStock();
            }
        }

        function switchAdminSubTab(subTab) {
            if (!window.gayatriIsAdmin) return showToast('या विभागासाठी प्रशासक प्रवेश आवश्यक आहे.', 'danger');
            document.querySelectorAll('.admin-subcontent').forEach(el => el.classList.add('hidden'));
            document.querySelectorAll('.admin-subtab-btn').forEach(btn => {
                btn.className = "admin-subtab-btn w-full text-left px-4 py-3 rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-100 transition flex items-center space-x-2";
            });

            document.getElementById('admin-subcontent-' + subTab).classList.remove('hidden');
            const activeBtn = document.getElementById('admin-subtab-btn-' + subTab);
            if (activeBtn) {
                activeBtn.className = "admin-subtab-btn w-full text-left px-4 py-3 rounded-lg text-sm font-bold text-[#1a5f7a] bg-teal-50 border-l-4 border-[#008891] transition flex items-center space-x-2";
            }

            if (subTab === 'billing') generateBillingData();
            else if (subTab === 'loans') switchLoanSubTab('issue-loan');
            else if (subTab === 'savings') switchSavingsSubTab('savings-rate');
            else if (subTab === 'ratemaster') renderRateMatrix();
            else if (subTab === 'settings') renderDairyUserList();
        }

        function switchLoanSubTab(subTabId) {
            if (!window.gayatriIsAdmin) return showToast('या विभागासाठी प्रशासक प्रवेश आवश्यक आहे.', 'danger');
            if (!document.getElementById('loan-subtab-content-' + subTabId)) return;
            document.querySelectorAll('.loan-subtab-content').forEach(el => el.classList.add('hidden'));
            document.querySelectorAll('.loan-subtab-btn').forEach(btn => btn.className = "loan-subtab-btn px-4 py-1.5 rounded-md text-xs font-bold text-gray-700");

            document.getElementById('loan-subtab-content-' + subTabId).classList.remove('hidden');
            document.getElementById('loan-subtab-btn-' + subTabId).className = "loan-subtab-btn px-4 py-1.5 rounded-md text-xs font-bold bg-white text-[#1a5f7a] shadow-sm";

            if (subTabId === 'individual-loan') renderIndividualLoanDetails();
            else if (subTabId === 'loan-statement') renderIndividualLoanStatement();
            else if (subTabId === 'loan-summary') renderOverallLoanSummary();
        }

        function switchSavingsSubTab(subTabId) {
            if (!window.gayatriIsAdmin) return showToast('या विभागासाठी प्रशासक प्रवेश आवश्यक आहे.', 'danger');
            document.querySelectorAll('.savings-subcontent').forEach(el => el.classList.add('hidden'));
            document.querySelectorAll('.savings-subtab-btn').forEach(btn => {
                btn.className = "savings-subtab-btn px-4 py-2 rounded-md text-xs font-bold text-gray-700 hover:bg-emerald-100 transition";
            });

            document.getElementById('savings-subcontent-' + subTabId).classList.remove('hidden');
            const activeBtn = document.getElementById('savings-subtab-btn-' + subTabId);
            if (activeBtn) {
                activeBtn.className = "savings-subtab-btn px-4 py-2 rounded-md text-xs font-bold bg-[#1a5f7a] text-white shadow transition";
            }

            if (subTabId === 'individual-savings') {
                populateFarmerDropdowns();
                renderIndividualSavingsDetails();
            }
            else if (subTabId === 'total-savings') renderTotalSavingsSummary();
        }

        function switchSaleSubTab(subTab) {
            document.querySelectorAll('.sale-subtab-content').forEach(el => el.classList.add('hidden'));
            document.getElementById('sale-tab-btn-register').className = "py-2.5 px-2 text-gray-600 hover:bg-gray-200 transition";
            document.getElementById('sale-tab-btn-walkin').className = "py-2.5 px-2 text-gray-600 hover:bg-gray-200 transition";

            if (subTab === 'register') {
                document.getElementById('sale-subtab-register').classList.remove('hidden');
                document.getElementById('sale-tab-btn-register').className = "py-2.5 px-2 bg-white text-[#1a5f7a] border-b-2 border-[#1a5f7a] transition shadow-inner font-bold";
            } else {
                document.getElementById('sale-subtab-walkin').classList.remove('hidden');
                document.getElementById('sale-tab-btn-walkin').className = "py-2.5 px-2 bg-white text-[#1a5f7a] border-b-2 border-[#1a5f7a] transition shadow-inner font-bold";
            }
        }

        function selectMilkType(type) {
            document.getElementById('form-milk-type').value = type;
            const buffBtn = document.getElementById('btn-milk-buff');
            const cowBtn = document.getElementById('btn-milk-cow');

            if (type === 'म्हैस') {
                buffBtn.className = "flex-1 py-2 px-2.5 rounded-md text-xs font-bold transition shadow-sm bg-[#008891] text-white border border-[#008891] flex items-center justify-center space-x-1.5";
                cowBtn.className = "flex-1 py-2 px-2.5 rounded-md text-xs font-bold transition shadow-sm bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 flex items-center justify-center space-x-1.5";
            } else {
                cowBtn.className = "flex-1 py-2 px-2.5 rounded-md text-xs font-bold transition shadow-sm bg-[#008891] text-white border border-[#008891] flex items-center justify-center space-x-1.5";
                buffBtn.className = "flex-1 py-2 px-2.5 rounded-md text-xs font-bold transition shadow-sm bg-white text-gray-700 border border-gray-300 hover:bg-gray-50 flex items-center justify-center space-x-1.5";
            }
            handleMilkTypeChange();
        }

        function handleMilkTypeChange() {
            const milkType = document.getElementById('form-milk-type').value;
            document.getElementById('form-snf').value = (milkType === 'गाय') ? '8.5' : '9.0';
            calculateMilkRate();
        }

        function lookupFarmerByCode() {
            const codeVal = parseInt(document.getElementById('form-farmer-code').value);
            const farmer = farmers.find(f => f.code === codeVal);
            if (farmer) {
                document.getElementById('form-farmer-name').value = farmer.name;
                selectMilkType(farmer.milkType || 'म्हैस');
            } else {
                document.getElementById('form-farmer-name').value = '';
            }
            calculateMilkRate();
        }

        function calculateMilkRate() {
            const milkType = document.getElementById('form-milk-type').value;
            const liters = parseFloat(document.getElementById('form-liters').value) || 0;
            const fatInput = document.getElementById('form-fat');
            const snfInput = document.getElementById('form-snf');
            const fat = parseFloat(fatInput.value) || 0;
            const snf = parseFloat(snfInput.value) || 0;
            const selectedFarmer = farmers.find((farmer) => Number(farmer.code) === Number(document.getElementById('form-farmer-code').value));
            const loanInput = document.getElementById('form-loan-ded');
            const editingEntry = Boolean(document.getElementById('editing-collection-id')?.value);
            if (loanInput && selectedFarmer && !editingEntry && Number(selectedFarmer.loanRecoveryPerCollection || 0) > 0) {
                const deduction = Math.round(Math.min(Number(selectedFarmer.loanRecoveryPerCollection), Number(selectedFarmer.loanBalance || 0)) * 100) / 100;
                loanInput.value = deduction.toFixed(2);
                loanInput.readOnly = true;
            } else if (loanInput) {
                loanInput.readOnly = false;
                if (!selectedFarmer && !editingEntry) loanInput.value = '0';
            }
            
            const autoSavings = Math.round(liters * savingsRateConfig);
            const savingsInput = document.getElementById('form-savings-ded');
            if (document.activeElement !== savingsInput && liters > 0) {
                savingsInput.value = autoSavings;
            }

            const savingsDed = parseFloat(document.getElementById('form-savings-ded').value) || 0;
            const loanDed = parseFloat(document.getElementById('form-loan-ded').value) || 0;

            const cfg = rateFormulaForDate(selectedCollectionDate(), milkType);
            const measurementsEntered = String(fatInput.value || '').trim() !== '' && String(snfInput.value || '').trim() !== '';
            const calculatedRate = measurementsEntered ? calculateRateFromFormula(cfg, fat, snf) : 0;

            const grossAmount = liters * calculatedRate;
            const netPayable = grossAmount - (savingsDed + loanDed);

            document.getElementById('form-rate-display').innerText = '₹ ' + calculatedRate.toFixed(2);
            document.getElementById('form-gross-display').innerText = '₹ ' + grossAmount.toFixed(2);
            document.getElementById('form-net-display').innerText = '₹ ' + (netPayable > 0 ? netPayable.toFixed(2) : '0.00');
        }

        function saveMilkCollection(event) {
            event.preventDefault();
            const farmerCode = parseInt(document.getElementById('form-farmer-code').value);
            const farmerName = document.getElementById('form-farmer-name').value;
            
            if (!farmerName || isNaN(farmerCode)) {
                showToast("कृपया वैध उत्पादक कोड प्रविष्ट करा!", "danger");
                return;
            }

            const now = new Date();
            const selectedIso = selectedCollectionDate();
            if (!selectedIso || selectedIso > localDateIso(now)) {
                return showToast('कृपया वैध संकलन तारीख निवडा.', 'danger');
            }
            const year = window.gayatriCurrentFinancialYear;
            if (year?.start_date && year?.end_date && (selectedIso < year.start_date || selectedIso > year.end_date)) {
                return showToast('या तारखेसाठी संबंधित आर्थिक वर्ष निवडा.', 'warning');
            }
            const collectionDate = selectedIso.split('-').reverse().join('/');
            const milkType = document.getElementById('form-milk-type').value;
            const editingId = document.getElementById('editing-collection-id') ? document.getElementById('editing-collection-id').value : '';
            const shiftKey = (value) => /संध्या|evening/i.test(String(value || '')) ? 'evening' : 'morning';
            const typeKey = (value) => /गाय|cow/i.test(String(value || '')) ? 'cow' : 'buffalo';
            const duplicateSlot = collections.some((entry) => String(entry.id) !== String(editingId)
                && String(entry.farmerCode) === String(farmerCode)
                && dairyDateIso(entry.date) === selectedIso
                && shiftKey(entry.shift) === shiftKey(currentShift)
                && typeKey(entry.milkType) === typeKey(milkType));
            if (duplicateSlot) {
                showToast(`या उत्पादकाची ${currentShift} सत्रातील ${milkType} दुधाची नोंद आधीच झाली आहे. प्रत्येक सत्रात गाय व म्हैस प्रत्येकी एक नोंद करता येते; दिवसाची कमाल मर्यादा ४ नोंदी आहे.`, 'danger');
                return;
            }

            const liters = parseFloat(document.getElementById('form-liters').value) || 0;
            const fat = parseFloat(document.getElementById('form-fat').value) || 0;
            const snf = parseFloat(document.getElementById('form-snf').value) || 0;
            const savingsDed = parseFloat(document.getElementById('form-savings-ded').value) || 0;
            const collectionFarmer = farmers.find((farmer) => Number(farmer.code) === Number(farmerCode));
            const editingCollection = Boolean(editingId);
            let loanDed = parseFloat(document.getElementById('form-loan-ded').value) || 0;
            if (!editingCollection && collectionFarmer && Number(collectionFarmer.loanRecoveryPerCollection || 0) > 0) {
                loanDed = Math.round(Math.min(Number(collectionFarmer.loanRecoveryPerCollection), Number(collectionFarmer.loanBalance || 0)) * 100) / 100;
                document.getElementById('form-loan-ded').value = loanDed.toFixed(2);
            }
            const rate = parseFloat(document.getElementById('form-rate-display').innerText.replace('₹ ', '')) || 0;
            const gross = liters * rate;
            const net = gross - (savingsDed + loanDed);

            const currentTime = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });

            if (editingId) {
                const existingIndex = collections.findIndex(c => c.id == editingId);
                if (existingIndex !== -1) {
                    const previous = collections[existingIndex];
                    const updated = { ...previous, date: collectionDate, shift: currentShift, farmerCode, farmerName, milkType, liters, fat, snf, rate, gross, savingsDed, loanDed, net };
                    reconcileCollectionFinances(previous, updated);
                    collections[existingIndex] = updated;
                    showToast("दूध नोंदणी अपडेट केली!", "success");
                }
                document.getElementById('editing-collection-id').value = '';
                const btnSaveText = document.getElementById('btn-save-text');
                if (btnSaveText) btnSaveText.innerText = 'जतन करा व पावती छापा';
            } else {
                const farmerForSms = farmers.find(f => f.code === farmerCode);
                const entry = { id: Date.now(), date: collectionDate, time: currentTime, shift: currentShift, farmerCode, farmerName, farmerPhone: farmerForSms?.phone || '', milkType, liters, fat, snf, rate, gross, savingsDed, loanDed, net, smsNotify: true };
                collections.push(entry);
                reconcileCollectionFinances(null, entry);
                triggerReceiptPrint(entry, collectionFarmer);
                showToast("दूध नोंदणी यशस्वीरित्या जतन केली!", "success");
            }

            localStorage.setItem(STORAGE_KEY_COLLECTIONS, JSON.stringify(collections));

            refreshCollectionDependents();

            document.getElementById('form-farmer-code').value = '';
            document.getElementById('form-farmer-name').value = '';
            document.getElementById('form-liters').value = '';
            document.getElementById('form-fat').value = '';
            document.getElementById('form-savings-ded').value = '0';
            document.getElementById('form-loan-ded').value = '0';
            document.getElementById('form-loan-ded').readOnly = false;
            calculateMilkRate();
        }

        function editCollection(id) {
            const item = collections.find(c => String(c.id) === String(id));
            if (!item) return;

            const dateInput = document.getElementById('collection-date');
            if (dateInput) dateInput.value = dairyDateIso(item.date) || selectedCollectionDate();
            if (item.shift && item.shift !== currentShift) {
                document.getElementById('header-shift-select').value = item.shift;
                changeShift(item.shift);
            }

            let editingInput = document.getElementById('editing-collection-id');
            if (!editingInput) {
                editingInput = document.createElement('input');
                editingInput.type = 'hidden';
                editingInput.id = 'editing-collection-id';
                document.getElementById('milk-collection-form').appendChild(editingInput);
            }
            editingInput.value = item.id;

            document.getElementById('form-farmer-code').value = item.farmerCode;
            document.getElementById('form-farmer-name').value = item.farmerName;
            selectMilkType(item.milkType);
            document.getElementById('form-liters').value = item.liters;
            document.getElementById('form-fat').value = item.fat;
            document.getElementById('form-snf').value = item.snf;
            document.getElementById('form-savings-ded').value = item.savingsDed;
            document.getElementById('form-loan-ded').value = item.loanDed;

            const btnSaveText = document.getElementById('btn-save-text');
            if (btnSaveText) btnSaveText.innerText = 'अपडेट करा व सेव्ह करा';

            calculateMilkRate();
            showToast("नोंदणी एडिट करण्यासाठी फॉर्ममध्ये लोड केली आहे", "warning");
        }

        function selectedCollectionDate() {
            return document.getElementById('collection-date')?.value || localDateIso(new Date());
        }

        function changeCollectionDate() {
            const input = document.getElementById('collection-date');
            const today = localDateIso(new Date());
            if (!input.value || input.value > today) input.value = today;
            resetMilkCollectionEntryForm();
            renderRecentCollections();
        }

        function renderRecentCollections() {
            const tbody = document.getElementById('recent-collection-tbody');
            tbody.innerHTML = '';
            const selectedDate = selectedCollectionDate();
            const selectedEntries = collections.filter(c => dairyDateIso(c.date) === selectedDate && c.shift === currentShift);
            document.getElementById('collection-count-badge').innerText = `एकूण: ${selectedEntries.length} संकलन`;

            if (selectedEntries.length === 0) {
                tbody.innerHTML = `<tr><td colspan="10" class="p-4 text-center text-gray-400">निवडलेल्या तारखेस या सत्रात कोणतीही नोंद नाही</td></tr>`;
                return;
            }

            selectedEntries.slice().reverse().forEach(item => {
                const tr = document.createElement('tr');
                tr.className = 'hover:bg-gray-50';
                tr.innerHTML = `
                    <td class="p-3 font-bold text-gray-900">${item.farmerCode}</td>
                    <td class="p-3">${item.farmerName}</td>
                    <td class="p-3"><span class="px-2 py-0.5 rounded text-xs font-semibold ${item.milkType === 'गाय' ? 'bg-amber-100 text-amber-800' : 'bg-blue-100 text-blue-800'}">${item.milkType}</span></td>
                    <td class="p-3 font-bold">${item.liters.toFixed(1)} L</td>
                    <td class="p-3 text-xs">${item.fat} / ${item.snf}</td>
                    <td class="p-3">₹${item.rate.toFixed(2)}</td>
                    <td class="p-3 font-semibold text-emerald-700">₹${(item.savingsDed || 0).toFixed(2)}</td>
                    <td class="p-3 font-semibold text-red-600">₹${(item.loanDed || 0).toFixed(2)}</td>
                    <td class="p-3 font-bold text-green-700">₹${item.net.toFixed(2)}</td>
                    <td class="p-3 text-right space-x-1">
                        <button type="button" data-onclick="editCollection('${escapeHtml(String(item.id))}')" class="rounded border border-teal-200 px-2 py-1 text-xs font-semibold text-teal-700" title="नोंद संपादित करा">एडिट</button>
                        <button type="button" data-onclick="printCollectionReceiptById(${item.id})" class="inline-flex items-center gap-1 rounded border border-teal-200 px-2 py-1 text-xs font-semibold text-teal-700 hover:bg-teal-50 hover:text-teal-900" title="पावती छापा (Print receipt)" aria-label="पावती छापा"><i class="fa-solid fa-print"></i><span>प्रिंट</span></button>
                        <button type="button" data-onclick="printCollectionReceiptById(${item.id}, true)" title="पावती PDF जतन करा" class="text-teal-700 p-1"><i class="fa-solid fa-file-pdf"></i> PDF</button>
                        <button data-onclick="openCollectionDeleteDialog(${item.id})" class="text-red-500 hover:text-red-700 p-1" title="मिटवा (Delete)"><i class="fa-solid fa-trash"></i></button>
                    </td>
                `;
                tbody.appendChild(tr);
            });
        }

        function printCollectionReceiptById(collectionId, save = false) {
            const entry = collections.find((item) => String(item.id) === String(collectionId));
            if (!entry) return showToast('संकलन नोंद सापडली नाही.', 'danger');
            const farmer = farmers.find((item) => Number(item.code) === Number(entry.farmerCode));
            triggerReceiptPrint(entry, farmer, save);
        }

        function printCurrentDocument(delay = 250, afterPrint = null, receiptSaveName = null) {
            if (document.body.classList.contains('print-receipt')) {
                const receipt = document.getElementById('receipt-print-area').cloneNode(true);
                receipt.classList.remove('hidden');
                const content = document.createElement('div');
                while (receipt.firstChild) content.appendChild(receipt.firstChild);
                if (content.textContent.length > 1800) {
                    document.body.classList.remove('print-receipt');
                    if (typeof afterPrint === 'function') afterPrint();
                    showToast('पावतीचा मजकूर 75 × 90 mm मध्ये बसत नाही. कृपया नाव किंवा नोंद लहान करा.', 'warning');
                    return;
                }
                receipt.appendChild(content);
                // Measure the actual wrapped content before shrinking the type.
                const probe = receipt.cloneNode(true);
                probe.style.cssText = 'position:fixed;left:-10000px;top:0;display:block;width:75mm;height:auto;visibility:hidden;overflow:visible;';
                document.body.appendChild(probe);
                const contentHeight = probe.firstElementChild.getBoundingClientRect().height;
                probe.remove();
                const availableHeight = 82 * 96 / 25.4;
                if (contentHeight > availableHeight) content.style.zoom = String(availableHeight / contentHeight);
                const html = `<!doctype html><html lang="mr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
                    @page { size: 75mm 90mm; margin: 0; }
                    * { box-sizing: border-box; }
                    html, body { margin: 0; padding: 0; width: 75mm; height: 90mm; overflow: hidden; background: white; color: black; font-family: "Nirmala UI", "Noto Sans Devanagari", Mangal, Arial, sans-serif; }
                    #receipt-print-area { display: block; width: 75mm; height: 90mm; margin: 0; padding: 0; overflow: hidden; overflow-wrap: anywhere; font-size: 10px; line-height: 1.25; }
                    #receipt-print-area table { width: 100%; table-layout: fixed; border-collapse: collapse; }
                    #receipt-print-area td { padding: 1px 0; vertical-align: top; overflow-wrap: anywhere; }
                    #receipt-print-area td:first-child { width: 62%; }
                    #receipt-print-area td:last-child { text-align: right; }
                </style><style>${document.getElementById('receipt-layout-styles').textContent}</style></head><body>${receipt.outerHTML}</body></html>`;
                window.setTimeout(async () => {
                    try {
                        if (receiptSaveName) await exportGayatriPdfDocument(html, receiptSaveName, { width: 213, height: 255 }, 'receipt');
                        else await sendGayatriPrintDocument(html, 'receipt', { width: 213, height: 255 });
                    }
                    finally {
                        document.body.classList.remove('print-receipt');
                        if (typeof afterPrint === 'function') afterPrint();
                    }
                }, delay);
                return;
            }
            let cleaned = false;
            const cleanup = () => {
                if (cleaned) return;
                cleaned = true;
                document.body.classList.remove('print-receipt', 'print-a4', 'print-landscape-report');
                if (typeof afterPrint === 'function') afterPrint();
            };
            if (!window.ReactNativeWebView?.postMessage) {
                window.addEventListener('afterprint', cleanup, { once: true });
            }
            window.setTimeout(() => {
                try {
                    window.print();
                } finally {
                    cleanup();
                }
            }, delay);
        }

        async function sendGayatriPrintDocument(html, kind, dimensions = {}) {
            if (window.gayatriPrint?.printHtml) {
                const result = await window.gayatriPrint.printHtml(html, kind);
                if (!result) showToast('प्रिंट रद्द झाले किंवा प्रिंटर उपलब्ध नाही.', 'warning');
                return;
            }
            if (window.ReactNativeWebView?.postMessage) {
                window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'PRINT', html, kind, ...dimensions }));
                return;
            }
            const frame = document.createElement('iframe');
            frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;border:0';
            document.body.appendChild(frame);
            frame.onload = () => {
                const cleanup = () => window.setTimeout(() => frame.remove(), 1000);
                frame.contentWindow.addEventListener('afterprint', cleanup, { once: true });
                frame.contentWindow.focus();
                frame.contentWindow.print();
                window.setTimeout(cleanup, 60000);
            };
            frame.srcdoc = html;
        }

        async function exportGayatriPdfDocument(html, filename, dimensions = {}, kind = 'roll') {
            if (window.gayatriPrint?.exportPdf) {
                const result = await window.gayatriPrint.exportPdf(html, filename, kind);
                if (result === 'SAVED') showToast('PDF यशस्वीरित्या जतन झाला.', 'success');
                else if (result === 'FAILED') showToast('PDF तयार करता आला नाही.', 'danger');
                return;
            }
            if (window.ReactNativeWebView?.postMessage) {
                window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'EXPORT_PDF', html, filename, kind, ...dimensions }));
                return;
            }
            await sendGayatriPrintDocument(html, kind, dimensions);
        }

        function triggerReceiptPrint(entry, farmer, save = false) {
            document.getElementById('receipt-fat-snf-row').style.display = '';
            document.getElementById('receipt-deductions-container').style.display = '';
            document.getElementById('receipt-balances-container').style.display = '';
            document.getElementById('receipt-credit-previous-row').style.display = 'none';
            document.getElementById('receipt-grand-total-row').style.display = 'none';
            const entryTime = entry.time || new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
            document.getElementById('receipt-date-time').innerText = entry.date + ' ' + entryTime;
            document.getElementById('receipt-farmer-code').innerText = entry.farmerCode;
            document.getElementById('receipt-farmer-name').innerText = entry.farmerName;
            document.getElementById('receipt-milk-type').innerText = entry.milkType;
            document.getElementById('receipt-liters').innerText = entry.liters.toFixed(1) + ' L';
            document.getElementById('receipt-fat-snf').innerText = entry.fat.toFixed(1) + ' / ' + entry.snf.toFixed(1);
            document.getElementById('receipt-rate').innerText = '₹ ' + entry.rate.toFixed(2);
            document.getElementById('receipt-gross').innerText = '₹ ' + entry.gross.toFixed(2);
            document.getElementById('receipt-savings').innerText = '₹ ' + entry.savingsDed;
            document.getElementById('receipt-loan-ded').innerText = '₹ ' + entry.loanDed;
            document.getElementById('receipt-net').innerText = '₹ ' + entry.net.toFixed(2);
            document.getElementById('receipt-total-savings').innerText = '₹ ' + (farmer ? (farmer.savingsBalance || 0) : 0);
            document.getElementById('receipt-total-loan-bal').innerText = '₹ ' + (farmer ? (farmer.loanBalance || 0) : 0);

            document.body.classList.remove('print-a4');
            document.body.classList.add('print-receipt');

            printCurrentDocument(250, null, save ? `Collection-${entry.id}.pdf` : null);
        }

        function resetMilkCollectionEntryForm() {
            const editingInput = document.getElementById('editing-collection-id');
            if (editingInput) editingInput.value = '';

            document.getElementById('form-farmer-code').value = '';
            document.getElementById('form-farmer-name').value = '';
            document.getElementById('form-liters').value = '';
            document.getElementById('form-fat').value = '';
            document.getElementById('form-savings-ded').value = '0';
            const loanInput = document.getElementById('form-loan-ded');
            loanInput.value = '0';
            loanInput.readOnly = false;

            const milkType = document.getElementById('form-milk-type').value;
            document.getElementById('form-snf').value = milkType === 'गाय' ? '8.5' : '9.0';
            const saveText = document.getElementById('btn-save-text');
            if (saveText) saveText.innerText = 'जतन करा व पावती छापा';
            calculateMilkRate();
        }

        function resetCollectionFormForRemovedFarmer(farmerCode) {
            const formCode = document.getElementById('form-farmer-code')?.value;
            const editingId = document.getElementById('editing-collection-id')?.value;
            const editingEntry = editingId && collections.find((item) => String(item.id) === String(editingId));
            if (Number(formCode) === Number(farmerCode)
                || Number(editingEntry?.farmerCode) === Number(farmerCode)) {
                resetMilkCollectionEntryForm();
            }
        }

        function resetRetailSaleEntryIfMatches(sale) {
            if (!sale) return;
            if (sale.saleCategory === 'रजिस्टर ग्राहक') {
                const customerCode = Number(sale.customerCode ?? String(sale.buyerName || '').split(' - ')[0]);
                const matches = Number(document.getElementById('reg-sale-farmer-select')?.value) === customerCode
                    && document.getElementById('reg-sale-milk-type')?.value === sale.milkType
                    && Number(document.getElementById('reg-sale-liters')?.value) === Number(sale.liters)
                    && Number(document.getElementById('reg-sale-rate')?.value) === Number(sale.rate);
                if (!matches) return;
                document.getElementById('reg-sale-liters').value = '';
                document.getElementById('reg-sale-rate').value = '';
                document.getElementById('reg-sale-total').value = '';
                return;
            }
            const matches = document.getElementById('walkin-buyer-name')?.value.trim() === String(sale.buyerName || '').trim()
                && document.getElementById('walkin-milk-type')?.value === sale.milkType
                && Number(document.getElementById('walkin-liters')?.value) === Number(sale.liters)
                && Number(document.getElementById('walkin-rate')?.value) === Number(sale.rate);
            if (!matches) return;
            document.getElementById('walkin-buyer-name').value = '';
            document.getElementById('walkin-liters').value = '';
            document.getElementById('walkin-rate').value = '';
            document.getElementById('walkin-total').value = '';
        }

        function resetRetailSaleFormForRemovedCustomer(customerCode) {
            const select = document.getElementById('reg-sale-farmer-select');
            const search = document.getElementById('reg-sale-customer-search');
            const exactSearchCode = String(search?.value || '').trim();
            const selectedCustomerRemoved = String(select?.value || '') === String(customerCode);
            const searchCustomerRemoved = exactSearchCode === String(customerCode);
            if (!selectedCustomerRemoved && !searchCustomerRemoved) return;
            if (search) search.value = '';
            if (select) select.value = '';
            document.getElementById('reg-sale-liters').value = '';
            document.getElementById('reg-sale-rate').value = '';
            document.getElementById('reg-sale-total').value = '';
            filterRegisterSaleCustomerOptions('');
        }

        function resetCustomerPaymentFormIfMatches(transaction) {
            if (!transaction) return;
            const matches = Number(document.getElementById('pay-bill-cust-select')?.value) === Number(transaction.custCode)
                && Number(document.getElementById('pay-bill-amount-input')?.value) === Number(transaction.amount)
                && String(document.getElementById('pay-bill-note-input')?.value || '') === String(transaction.note || 'बिल जमा');
            if (!matches) return;
            document.getElementById('pay-bill-amount-input').value = '';
            document.getElementById('pay-bill-note-input').value = '';
        }

        function resetWholeDairyFormIfMatches(sale) {
            if (!sale) return;
            const partnerId = sale.partnerId ?? wholeDairyPartners.find((partner) => partner.name === sale.buyerName)?.id;
            const matches = String(document.getElementById('whole-dairy-name')?.value || '') === String(partnerId || '')
                && selectedWholeDairySaleDate() === toIsoDate(sale.date)
                && document.getElementById('whole-dairy-milk-type')?.value === sale.milkType
                && document.getElementById('whole-dairy-pay-type')?.value === sale.payType
                && Number(document.getElementById('whole-dairy-liters')?.value) === Number(sale.liters)
                && Number(document.getElementById('whole-dairy-rate')?.value) === Number(sale.rate);
            if (!matches) return;
            document.getElementById('whole-dairy-name').value = '';
            document.getElementById('whole-dairy-liters').value = '';
            document.getElementById('whole-dairy-rate').value = '';
            document.getElementById('whole-dairy-total').value = '';
        }

        function resetExpenseFormIfMatches(expense) {
            if (!expense) return;
            const matches = document.getElementById('exp-date')?.value === toIsoDate(expense.date)
                && document.getElementById('exp-shift')?.value === expense.shift
                && document.getElementById('exp-category')?.value === expense.category
                && document.getElementById('exp-pay-mode')?.value === expense.payMode
                && Number(document.getElementById('exp-amount')?.value) === Number(expense.amount)
                && String(document.getElementById('exp-note')?.value || '') === String(expense.note || '');
            if (!matches) return;
            document.getElementById('exp-amount').value = '';
            document.getElementById('exp-note').value = '';
        }

        function collectionFormMatchesEntry(item) {
            if (!item) return false;
            return Number(document.getElementById('form-farmer-code').value) === Number(item.farmerCode)
                && document.getElementById('form-milk-type').value === item.milkType
                && Number(document.getElementById('form-liters').value) === Number(item.liters)
                && Number(document.getElementById('form-fat').value) === Number(item.fat)
                && Number(document.getElementById('form-snf').value) === Number(item.snf);
        }

        function openCollectionDeleteDialog(id) {
            const item = collections.find((entry) => String(entry.id) === String(id));
            if (!item) return;
            pendingCollectionDeleteId = String(item.id);
            document.getElementById('collection-delete-details').textContent = `${item.farmerCode} · ${item.farmerName}`;
            document.getElementById('collection-delete-dialog').classList.remove('hidden');
            document.getElementById('cancel-collection-delete').focus({ preventScroll: true });
        }

        function cancelCollectionDelete() {
            pendingCollectionDeleteId = null;
            const dialog = document.getElementById('collection-delete-dialog');
            if (dialog.contains(document.activeElement)) document.activeElement.blur();
            dialog.classList.add('hidden');
        }

        function confirmCollectionDelete() {
            const id = pendingCollectionDeleteId;
            cancelCollectionDelete();
            if (id !== null) deleteCollection(id);
        }

        function openRecordDeleteDialog(message, action) {
            const dialog = document.getElementById('record-delete-dialog');
            if (!dialog || typeof action !== 'function') return;
            pendingRecordDeleteAction = action;
            document.getElementById('record-delete-description').textContent = message;
            dialog.classList.remove('hidden');
            document.getElementById('cancel-record-delete').focus({ preventScroll: true });
        }

        function cancelRecordDelete() {
            pendingRecordDeleteAction = null;
            const dialog = document.getElementById('record-delete-dialog');
            if (dialog.contains(document.activeElement)) document.activeElement.blur();
            dialog.classList.add('hidden');
        }

        function confirmRecordDelete() {
            const action = pendingRecordDeleteAction;
            cancelRecordDelete();
            if (action) action();
        }

        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && pendingCollectionDeleteId !== null) {
                event.preventDefault();
                cancelCollectionDelete();
            } else if (event.key === 'Escape' && pendingRecordDeleteAction !== null) {
                event.preventDefault();
                cancelRecordDelete();
            }
        });

        function reconcileCollectionFinances(previous, next) {
            const round = (amount) => Math.round((Number(amount) || 0) * 100) / 100;
            if (previous) {
                const previousFarmer = farmers.find((farmer) => Number(farmer.code) === Number(previous.farmerCode));
                const linkedRecoveries = loans.filter((loan) => loan.type === 'कपात'
                    && Number(loan.farmerCode) === Number(previous.farmerCode)
                    && (String(loan.collectionId) === String(previous.id)
                        || (loan.collectionId == null && String(loan.id) === String(previous.id))));
                if (previousFarmer) {
                    previousFarmer.savingsBalance = round(Number(previousFarmer.savingsBalance || 0) - Number(previous.savingsDed || 0));
                    const recovered = linkedRecoveries.length
                        ? linkedRecoveries.reduce((sum, loan) => sum + Number(loan.amount || 0), 0)
                        : Number(previous.loanDed || 0);
                    previousFarmer.loanBalance = round(Number(previousFarmer.loanBalance || 0) + recovered);
                }
                if (linkedRecoveries.length) {
                    const linked = new Set(linkedRecoveries);
                    loans = loans.filter((loan) => !linked.has(loan));
                }
            }
            if (next) {
                const nextFarmer = farmers.find((farmer) => Number(farmer.code) === Number(next.farmerCode));
                if (nextFarmer) {
                    nextFarmer.savingsBalance = round(Number(nextFarmer.savingsBalance || 0) + Number(next.savingsDed || 0));
                    const recovery = round(next.loanDed);
                    if (recovery > 0) {
                        nextFarmer.loanBalance = round(Number(nextFarmer.loanBalance || 0) - recovery);
                        loans.push({ id: `${next.id}-recovery`, collectionId: next.id, farmerCode: nextFarmer.code,
                            date: next.date, type: 'कपात', amount: recovery, note: 'दूध बिलातून कर्ज/अ‍ॅडव्हान्स कपात' });
                    }
                }
            }
            localStorage.setItem(STORAGE_KEY_FARMERS, JSON.stringify(farmers));
            localStorage.setItem(STORAGE_KEY_LOANS, JSON.stringify(loans));
        }

        function refreshCollectionDependents() {
            renderRecentCollections();
            renderDailySummary();
            renderMilkStock();
            renderIndividualSavingsDetails();
            renderTotalSavingsSummary();
            renderIndividualLoanDetails();
            renderIndividualLoanStatement();
            renderOverallLoanSummary();
            generateBillingData();
            calculateBonusAll();
            renderComprehensiveReport();
        }

        function deleteCollection(id) {
            if (collections.some((entry) => String(entry.id) === String(id))) {
                const deletedId = String(id);
                const editingInput = document.getElementById('editing-collection-id');
                const deletedEditedEntry = editingInput && String(editingInput.value) === deletedId;
                const item = collections.find(c => String(c.id) === deletedId);
                const editingAnotherEntry = Boolean(editingInput?.value) && String(editingInput.value) !== deletedId;
                const resetDeletedEntryForm = deletedEditedEntry
                    || (!editingAnotherEntry && collectionFormMatchesEntry(item));
                if (item) reconcileCollectionFinances(item, null);
                collections = collections.filter(c => String(c.id) !== deletedId);
                localStorage.setItem(STORAGE_KEY_COLLECTIONS, JSON.stringify(collections));
                if (resetDeletedEntryForm) resetMilkCollectionEntryForm();
                refreshCollectionDependents();
                showToast("नोंद यशस्वीरित्या मिटवली", "warning");
            }
        }

        function renderDailySummary() {
            const today = new Date().toLocaleDateString('en-GB');
            const todaysEntries = collections.filter(c => c.date === today && c.shift === currentShift);
            let cowL = 0, cowA = 0, buffL = 0, buffA = 0;

            todaysEntries.forEach(item => {
                if (item.milkType === 'गाय') { cowL += item.liters; cowA += item.net; }
                else { buffL += item.liters; buffA += item.net; }
            });

            document.getElementById('summary-cow-liters').innerText = cowL.toFixed(1) + ' L';
            document.getElementById('summary-cow-amount').innerText = '₹ ' + cowA.toFixed(2);
            document.getElementById('summary-buffalo-liters').innerText = buffL.toFixed(1) + ' L';
            document.getElementById('summary-buffalo-amount').innerText = '₹ ' + buffA.toFixed(2);
            document.getElementById('summary-grand-liters').innerText = (cowL + buffL).toFixed(1) + ' L';
            document.getElementById('summary-grand-amount').innerText = '₹ ' + (cowA + buffA).toFixed(2);
        }

        function calculateRegSaleTotal() {
            const l = parseFloat(document.getElementById('reg-sale-liters').value) || 0;
            const r = parseFloat(document.getElementById('reg-sale-rate').value) || 0;
            document.getElementById('reg-sale-total').value = (l * r).toFixed(2);
        }

        function sellingRateForMilkType(milkType) {
            const value = milkType === 'गाय' ? saleRatesConfig.cow : saleRatesConfig.buff;
            return Number(value || (milkType === 'गाय' ? 55 : 75));
        }

        function selectRegisterSaleRate() {
            const type = document.getElementById('reg-sale-milk-type')?.value || 'म्हैस';
            const rate = document.getElementById('reg-sale-rate');
            if (rate) rate.value = sellingRateForMilkType(type).toFixed(2);
            calculateRegSaleTotal();
        }

        function selectWalkinSaleRate() {
            const type = document.getElementById('walkin-milk-type')?.value || 'म्हैस';
            const rate = document.getElementById('walkin-rate');
            if (rate) rate.value = sellingRateForMilkType(type).toFixed(2);
            calculateWalkinSaleTotal();
        }

        function calculateWalkinSaleTotal() {
            const l = parseFloat(document.getElementById('walkin-liters').value) || 0;
            const r = parseFloat(document.getElementById('walkin-rate').value) || 0;
            document.getElementById('walkin-total').value = (l * r).toFixed(2);
        }

        function saveRegisterCustomerSale(payMode = 'Cash') {
            const custCode = document.getElementById('reg-sale-farmer-select').value;
            const customer = saleCustomers.find(c => c.code == custCode);
            if (!customer) return showToast("कृपया वैध दूध विक्री ग्राहक निवडा", "danger");

            const milkType = document.getElementById('reg-sale-milk-type').value;
            const liters = parseFloat(document.getElementById('reg-sale-liters').value) || 0;
            const rate = parseFloat(document.getElementById('reg-sale-rate').value) || 0;
            if (liters <= 0 || rate <= 0) return showToast("कृपया लिटर आणि दर टाका!", "danger");

            const total = liters * rate;
            const previousBalance = Number(customer.balanceBill || 0);

            customer.totalPurchased = (customer.totalPurchased || 0) + total;
            if (payMode === 'Credit') {
                customer.balanceBill = (customer.balanceBill || 0) + total;
            } else {
                customer.paidBill = (customer.paidBill || 0) + total;
            }
            localStorage.setItem(STORAGE_KEY_SALE_CUSTOMERS, JSON.stringify(saleCustomers));

            const saleRecord = {
                id: Date.now(),
                date: new Date().toLocaleDateString('en-GB'),
                time: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }),
                shift: currentShift,
                saleCategory: 'रजिस्टर ग्राहक',
                buyerName: `${customer.code} - ${customer.name}`,
                customerCode: customer.code,
                milkType,
                liters,
                rate,
                total,
                payMode,
                previousBalance,
                totalCreditBalance: Number(customer.balanceBill || 0)
            };

            sales.push(saleRecord);
            localStorage.setItem(STORAGE_KEY_SALES, JSON.stringify(sales));

            renderSalesLog();
            populateSaleCustomerDropdowns();
            triggerSaleReceiptPrint(saleRecord);
            showToast(`रजिस्टर ग्राहक दूध विक्री (${payMode}) जतन झाली!`, "success");

            document.getElementById('reg-sale-liters').value = '';
            document.getElementById('reg-sale-rate').value = '';
            document.getElementById('reg-sale-total').value = '';
        }

        function saveWalkinCustomerSale(payMode = 'Cash') {
            const buyerName = document.getElementById('walkin-buyer-name').value;
            if (!buyerName) return showToast("कृपया ग्राहकाचे नाव टाका!", "danger");

            const milkType = document.getElementById('walkin-milk-type').value;
            const liters = parseFloat(document.getElementById('walkin-liters').value) || 0;
            const rate = parseFloat(document.getElementById('walkin-rate').value) || 0;
            if (liters <= 0 || rate <= 0) return showToast("कृपया लिटर आणि दर टाका!", "danger");

            const total = liters * rate;
            const saleRecord = {
                id: Date.now(),
                date: new Date().toLocaleDateString('en-GB'),
                time: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }),
                shift: currentShift,
                saleCategory: 'वॉक-इन ग्राहक',
                buyerName,
                milkType,
                liters,
                rate,
                total,
                payMode
            };

            sales.push(saleRecord);
            localStorage.setItem(STORAGE_KEY_SALES, JSON.stringify(sales));

            renderSalesLog();
            triggerSaleReceiptPrint(saleRecord);
            showToast(`वॉक-इन ग्राहक दूध विक्री (${payMode}) जतन झाली!`, "success");

            document.getElementById('walkin-buyer-name').value = '';
            document.getElementById('walkin-liters').value = '';
            document.getElementById('walkin-rate').value = '';
            document.getElementById('walkin-total').value = '';
        }

        function triggerSaleReceiptPrint(sale, save = false) {
            document.getElementById('receipt-date-time').innerText = sale.date + ' ' + (sale.time || '');
            document.getElementById('receipt-farmer-code').innerText = sale.saleCategory;
            document.getElementById('receipt-farmer-name').innerText = sale.buyerName;
            document.getElementById('receipt-milk-type').innerText = sale.milkType;

            document.getElementById('receipt-liters').innerText = sale.liters.toFixed(1) + ' L';
            document.getElementById('receipt-fat-snf-row').style.display = 'none';
            document.getElementById('receipt-rate').innerText = '₹ ' + sale.rate.toFixed(2);
            document.getElementById('receipt-gross').innerText = '₹ ' + Number(sale.total || 0).toFixed(2);

            const isRegisteredCustomer = sale.saleCategory === 'रजिस्टर ग्राहक';
            document.getElementById('receipt-credit-previous-row').style.display = isRegisteredCustomer ? 'table-row' : 'none';
            document.getElementById('receipt-grand-total-row').style.display = isRegisteredCustomer ? 'table-row' : 'none';
            document.getElementById('receipt-credit-previous').innerText = '₹ ' + Number(sale.previousBalance || 0).toFixed(2);
            document.getElementById('receipt-grand-total').innerText = '₹ ' + (Number(sale.total || 0) + Number(sale.previousBalance || 0)).toFixed(2);

            document.getElementById('receipt-deductions-container').style.display = 'none';
            document.getElementById('receipt-balances-container').style.display = 'none';

            document.body.classList.remove('print-a4');
            document.body.classList.add('print-receipt');

            printCurrentDocument(250, () => {
                document.getElementById('receipt-fat-snf-row').style.display = '';
                document.getElementById('receipt-deductions-container').style.display = '';
                document.getElementById('receipt-balances-container').style.display = '';
                document.getElementById('receipt-credit-previous-row').style.display = 'none';
                document.getElementById('receipt-grand-total-row').style.display = 'none';
            }, save ? `Sale-${sale.id}.pdf` : null);
        }

        function printSaleReceiptById(saleId, save = false) {
            const sale = sales.find(s => s.id === saleId);
            if (sale) triggerSaleReceiptPrint(sale, save);
        }

        function deleteSaleRecord(saleId, confirmed = false) {
            const sale = sales.find((item) => String(item.id) === String(saleId));
            if (!sale) return;
            const warning = `ही विक्री नोंद हटवायची आहे का? ${sale.date || ''} · ${sale.buyerName || 'ग्राहक'} · ${money(sale.total)}. नोंद हटवल्यावर ग्राहकाची खरेदी, जमा किंवा बाकीची रक्कम दुरुस्त होईल. ही कृती परत करता येणार नाही.`;
            if (!confirmed) return openRecordDeleteDialog(warning, () => deleteSaleRecord(saleId, true));

            if (sale.saleCategory === 'रजिस्टर ग्राहक') {
                const code = Number(sale.customerCode ?? String(sale.buyerName || '').split(' - ')[0]);
                const customer = saleCustomers.find((item) => Number(item.code) === code);
                if (customer) {
                    const amount = Number(sale.total || 0);
                    customer.totalPurchased = Math.max(0, Number(customer.totalPurchased || 0) - amount);
                    if (sale.payMode === 'Credit') {
                        customer.balanceBill = Math.max(0, Number(customer.balanceBill || 0) - amount);
                    } else {
                        customer.paidBill = Math.max(0, Number(customer.paidBill || 0) - amount);
                    }
                    localStorage.setItem(STORAGE_KEY_SALE_CUSTOMERS, JSON.stringify(saleCustomers));
                    saleCustomerDropdownSignature = '';
                }
            }

            resetRetailSaleEntryIfMatches(sale);
            sales = sales.filter((item) => String(item.id) !== String(saleId));
            localStorage.setItem(STORAGE_KEY_SALES, JSON.stringify(sales));
            populateSaleCustomerDropdowns();
            renderSalesLog();
            renderSaleCustomersTable();
            showSelectedCustBalanceInfo();
            renderIndividualCustomerReport();
            renderComprehensiveReport();
            showToast('विक्री नोंद हटवली आणि संबंधित ग्राहकाची रक्कम दुरुस्त केली.', 'warning');
        }

        function renderSalesLog() {
            const tbody = document.getElementById('sales-log-tbody');
            tbody.innerHTML = '';
            const today = new Date().toLocaleDateString('en-GB');
            const todaySales = sales.filter(s => s.date === today);
            if (todaySales.length === 0) {
                tbody.innerHTML = `<tr><td colspan="5" class="text-center p-3 text-gray-400">आज विक्री नोंद नाही</td></tr>`;
                return;
            }
            const rows = todaySales.slice().reverse().map(s => {
                const modeBadge = s.payMode === 'Credit' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800';
                return `
                    <tr class="border-b hover:bg-gray-50">
                        <td class="p-1.5 flex flex-col space-y-0.5">
                            <span class="px-1 py-0.5 text-[9px] rounded font-bold ${s.saleCategory === 'रजिस्टर ग्राहक' ? 'bg-teal-100 text-teal-800' : 'bg-orange-100 text-orange-800'}">${s.saleCategory}</span>
                            <span class="px-1 py-0.5 text-[9px] rounded font-bold ${modeBadge}">${s.payMode || 'Cash'}</span>
                        </td>
                        <td class="p-1.5 font-medium text-gray-800">${s.buyerName}</td>
                        <td class="p-1.5 font-bold">${s.liters} L</td>
                        <td class="p-1.5 font-bold text-teal-800 text-right">₹${s.total.toFixed(2)}</td>
                        <td class="p-1.5 text-center">
                            <div class="flex items-center justify-center gap-2">
                                <button data-onclick="printSaleReceiptById(${s.id})" class="text-indigo-600 hover:text-indigo-800" title="पावती छापा" aria-label="पावती छापा"><i class="fa-solid fa-print"></i></button>
                                <button data-onclick="printSaleReceiptById(${s.id}, true)" class="text-indigo-600" title="पावती PDF जतन करा">PDF</button>
                                <button data-onclick="deleteSaleRecord('${escapeHtml(String(s.id))}')" class="rounded border border-red-200 px-1.5 py-1 text-red-600 hover:bg-red-50 hover:text-red-800" title="विक्री नोंद हटवा" aria-label="विक्री नोंद हटवा"><i class="fa-solid fa-trash"></i></button>
                            </div>
                        </td>
                    </tr>
                `;
            });
            tbody.innerHTML = rows.join('');
        }

        function populateFarmerDropdowns() {
            const issueSelect = document.getElementById('loan-farmer-select');
            const depositSelect = document.getElementById('loan-deposit-farmer-select');
            const recoverySelect = document.getElementById('loan-recovery-farmer-select');
            const indivSelect = document.getElementById('indiv-loan-farmer-select');
            const statementSelect = document.getElementById('statement-loan-farmer-select');
            const indivSavingsSelect = document.getElementById('indiv-savings-farmer-select');
            const indivSavingsCodeInput = document.getElementById('indiv-savings-farmer-code');

            let html = '<option value="">-- उत्पादक निवडा --</option>';
            farmers.forEach(f => { html += `<option value="${f.code}">${f.code} - ${f.name}</option>`; });
            for (const select of [issueSelect, depositSelect, recoverySelect, indivSelect, statementSelect, indivSavingsSelect]) {
                if (!select) continue;
                const selected = select.value;
                select.innerHTML = html;
                if (selected && farmers.some((farmer) => String(farmer.code) === selected)) select.value = selected;
            }
            if (indivSavingsCodeInput) indivSavingsCodeInput.value = indivSavingsSelect?.value || '';
            if (recoverySelect && !recoverySelect.value) {
                const configured = farmers.find((farmer) => Number(farmer.loanBalance || 0) > 0 && Number(farmer.loanRecoveryPerCollection || 0) > 0)
                    || farmers.find((farmer) => Number(farmer.loanBalance || 0) > 0);
                if (configured) recoverySelect.value = String(configured.code);
            }
            showLoanDepositBalance();
            showLoanRecoveryBalance();
        }

        function renderFarmersTable() {
            const tbody = document.getElementById('farmer-table-tbody');
            const rows = farmers.map(f => `
                    <tr class="hover:bg-gray-50">
                        <td class="p-3 font-bold">${f.code}</td>
                        <td class="p-3 font-semibold text-gray-800">${f.name}</td>
                        <td class="p-3 text-gray-600">${f.phone || '-'}</td>
                        <td class="p-3"><span class="px-2 py-0.5 rounded text-xs ${f.milkType === 'गाय' ? 'bg-amber-100 text-amber-800' : 'bg-blue-100 text-blue-800'}">${f.milkType}</span></td>
                        <td class="p-3 text-green-700 font-bold">₹${f.savingsBalance || 0}</td>
                        <td class="p-3 text-red-600 font-bold">₹${f.loanBalance || 0}</td>
                        <td class="p-3 text-right">
                            <div class="flex items-center justify-end gap-2">
                                <button data-onclick="editFarmer(${f.code})" class="text-blue-600 hover:text-blue-800" title="संपादित करा" aria-label="उत्पादक संपादित करा"><i class="fa-solid fa-pen-to-square"></i></button>
                                <button data-onclick="deleteFarmer(${f.code})" class="rounded border border-red-200 px-2 py-1 text-red-600 hover:bg-red-50 hover:text-red-800" title="उत्पादक हटवा" aria-label="उत्पादक हटवा"><i class="fa-solid fa-trash"></i></button>
                            </div>
                        </td>
                    </tr>
                `);
            tbody.innerHTML = rows.join('');
            populateFarmerDropdowns();
            const recoveryDateInput = document.getElementById('loan-deposit-date');
            if (recoveryDateInput && !recoveryDateInput.value) recoveryDateInput.value = localDateIso(new Date());
        }

        function getNextFarmerCode() {
            if (!farmers || farmers.length === 0) return 101;
            const existingCodes = farmers.map(f => parseInt(f.code)).filter(c => !isNaN(c)).sort((a, b) => a - b);
            const maxCode = existingCodes[existingCodes.length - 1];
            return maxCode >= 101 ? maxCode + 1 : 101;
        }

        function openAddFarmerModal() {
            document.getElementById('farmer-modal-title').innerText = "नवीन उत्पादक जोडा";
            document.getElementById('modal-is-edit').value = "false";
            document.getElementById('modal-farmer-code').value = getNextFarmerCode();
            document.getElementById('modal-farmer-name').value = '';
            document.getElementById('modal-farmer-phone').value = '';
            document.getElementById('modal-farmer-milktype').value = 'म्हैस';
            document.getElementById('farmer-modal').classList.remove('hidden');
        }

        function closeFarmerModal() { document.getElementById('farmer-modal').classList.add('hidden'); }

        function saveFarmer(event) {
            event.preventDefault();
            const code = parseInt(document.getElementById('modal-farmer-code').value);
            const name = document.getElementById('modal-farmer-name').value;
            const phone = document.getElementById('modal-farmer-phone').value;
            const milkType = document.getElementById('modal-farmer-milktype').value;
            const isEdit = document.getElementById('modal-is-edit').value === "true";

            if (!code || isNaN(code) || code <= 0) {
                showToast("कृपया वैध उत्पादक कोड प्रविष्ट करा!", "danger");
                return;
            }

            let existing = farmers.find(f => f.code === code);

            if (!isEdit && existing) {
                showToast(`कोड ${code} असलेला उत्पादक आधीपासूनच अस्तित्वात आहे!`, "danger");
                return;
            }

            if (isEdit && existing) { 
                existing.name = name; 
                existing.phone = phone; 
                existing.milkType = milkType; 
            } else { 
                farmers.push({ code, name, phone, milkType, savingsBalance: 0, loanBalance: 0 }); 
            }

            localStorage.setItem(STORAGE_KEY_FARMERS, JSON.stringify(farmers));
            renderFarmersTable();
            closeFarmerModal();
            showToast("उत्पादक जतन झाला", "success");
        }

        function editFarmer(code) {
            const f = farmers.find(item => item.code === code);
            if (f) {
                document.getElementById('farmer-modal-title').innerText = "उत्पादक माहिती बदला";
                document.getElementById('modal-is-edit').value = "true";
                document.getElementById('modal-farmer-code').value = f.code;
                document.getElementById('modal-farmer-name').value = f.name;
                document.getElementById('modal-farmer-phone').value = f.phone || '';
                document.getElementById('modal-farmer-milktype').value = f.milkType || 'म्हैस';
                document.getElementById('farmer-modal').classList.remove('hidden');
            }
        }

        function deleteFarmer(code, confirmed = false) {
            const farmer = farmers.find((item) => Number(item.code) === Number(code));
            if (!farmer) return;
            const savingsBalance = Number(farmer.savingsBalance || 0);
            const loanBalance = Number(farmer.loanBalance || 0);
            if (savingsBalance > 0 || loanBalance > 0) {
                return showToast(`हा उत्पादक हटवण्यापूर्वी बचत आणि कर्ज शिल्लक निकाली काढा. बचत ${money(savingsBalance)}, कर्ज ${money(loanBalance)}.`, 'danger');
            }
            const linkedCollections = collections.filter((item) => Number(item.farmerCode) === Number(code)).length;
            const linkedLoans = loans.filter((item) => Number(item.farmerCode) === Number(code)).length;
            const warning = `उत्पादक ${farmer.code} - ${farmer.name} यांची नोंद हटवायची आहे का? हा उत्पादक यादीतून काढला जाईल. जुन्या दूध संकलन (${linkedCollections}) आणि कर्ज नोंदी (${linkedLoans}) जतन राहतील. ही कृती परत करता येणार नाही.`;
            if (!confirmed) return openRecordDeleteDialog(warning, () => deleteFarmer(code, true));
            farmers = farmers.filter((item) => Number(item.code) !== Number(code));
            localStorage.setItem(STORAGE_KEY_FARMERS, JSON.stringify(farmers));
            resetCollectionFormForRemovedFarmer(code);
            renderFarmersTable();
            window.renderAllDairyData?.();
            showToast('उत्पादक यादीतून हटवला. जुन्या नोंदी जतन आहेत.', 'warning');
        }

        function filterFarmerTable() {
            const q = document.getElementById('farmer-search-input').value.toLowerCase();
            document.querySelectorAll('#farmer-table-tbody tr').forEach(r => {
                r.style.display = r.innerText.toLowerCase().includes(q) ? '' : 'none';
            });
        }

        function renderSaleCustomersTable() {
            const tbody = document.getElementById('sale-customer-table-tbody');
            if (!tbody) return;
            const rows = saleCustomers.map(c => `
                    <tr class="hover:bg-gray-50">
                        <td class="p-3 font-bold text-gray-900">${c.code}</td>
                        <td class="p-3 font-semibold text-gray-800">${c.name}</td>
                        <td class="p-3 text-gray-600">${c.phone || '-'}</td>
                        <td class="p-3"><span class="px-2 py-0.5 rounded text-xs font-bold ${c.milkType === 'गाय' ? 'bg-amber-100 text-amber-800' : 'bg-blue-100 text-blue-800'}">${c.milkType}</span></td>
                        <td class="p-3 font-bold text-gray-800">₹ ${(c.totalPurchased || 0).toFixed(2)}</td>
                        <td class="p-3 font-bold text-emerald-700">₹ ${(c.paidBill || 0).toFixed(2)}</td>
                        <td class="p-3 font-black text-red-600">₹ ${(c.balanceBill || 0).toFixed(2)}</td>
                        <td class="p-3 text-right">
                            <div class="flex items-center justify-end gap-2">
                                <button data-onclick="editSaleCustomer(${c.code})" class="text-blue-600 hover:text-blue-800" title="संपादित करा" aria-label="ग्राहक संपादित करा"><i class="fa-solid fa-pen-to-square"></i></button>
                                <button data-onclick="deleteSaleCustomer(${c.code})" class="rounded border border-red-200 px-2 py-1 text-red-600 hover:bg-red-50 hover:text-red-800" title="ग्राहक हटवा" aria-label="दूध विक्री ग्राहक हटवा"><i class="fa-solid fa-trash"></i></button>
                            </div>
                        </td>
                    </tr>
                `);
            tbody.innerHTML = rows.join('');
            populateSaleCustomerDropdowns();
        }

        function getNextSaleCustomerCode() {
            if (!saleCustomers || saleCustomers.length === 0) return 501;
            const existingCodes = saleCustomers.map(c => parseInt(c.code)).filter(code => !isNaN(code)).sort((a, b) => a - b);
            const maxCode = existingCodes[existingCodes.length - 1];
            return maxCode >= 501 ? maxCode + 1 : 501;
        }

        function openAddSaleCustomerModal() {
            document.getElementById('sale-cust-modal-title').innerText = "नवीन दुग्ध विक्री ग्राहक जोडा";
            document.getElementById('modal-cust-is-edit').value = "false";
            document.getElementById('modal-sale-cust-code').value = getNextSaleCustomerCode();
            document.getElementById('modal-sale-cust-name').value = '';
            document.getElementById('modal-sale-cust-phone').value = '';
            document.getElementById('modal-sale-cust-milktype').value = 'म्हैस';
            document.getElementById('sale-customer-modal').classList.remove('hidden');
        }

        function closeAddSaleCustomerModal() {
            document.getElementById('sale-customer-modal').classList.add('hidden');
        }

        function saveSaleCustomer(event) {
            event.preventDefault();
            const code = parseInt(document.getElementById('modal-sale-cust-code').value);
            const name = document.getElementById('modal-sale-cust-name').value;
            const phone = document.getElementById('modal-sale-cust-phone').value;
            const milkType = document.getElementById('modal-sale-cust-milktype').value;
            const isEdit = document.getElementById('modal-cust-is-edit').value === "true";

            if (!code || isNaN(code)) return showToast("कृपया वैध ग्राहक आयडी प्रविष्ट करा", "danger");

            let existing = saleCustomers.find(c => c.code === code);
            if (!isEdit && existing) {
                return showToast(`आयडी ${code} असलेला ग्राहक आधीपासूनच अस्तित्वात आहे!`, "danger");
            }

            if (isEdit && existing) {
                existing.name = name;
                existing.phone = phone;
                existing.milkType = milkType;
            } else {
                saleCustomers.push({ code, name, phone, milkType, totalPurchased: 0, paidBill: 0, balanceBill: 0 });
            }

            localStorage.setItem(STORAGE_KEY_SALE_CUSTOMERS, JSON.stringify(saleCustomers));
            renderSaleCustomersTable();
            closeAddSaleCustomerModal();
            showToast("विक्री ग्राहक जतन झाला!", "success");
        }

        function editSaleCustomer(code) {
            const cust = saleCustomers.find(c => c.code === code);
            if (cust) {
                document.getElementById('sale-cust-modal-title').innerText = "विक्री ग्राहक बदल करा";
                document.getElementById('modal-cust-is-edit').value = "true";
                document.getElementById('modal-sale-cust-code').value = cust.code;
                document.getElementById('modal-sale-cust-name').value = cust.name;
                document.getElementById('modal-sale-cust-phone').value = cust.phone || '';
                document.getElementById('modal-sale-cust-milktype').value = cust.milkType || 'म्हैस';
                document.getElementById('sale-customer-modal').classList.remove('hidden');
            }
        }

        function deleteSaleCustomer(code, confirmed = false) {
            const customer = saleCustomers.find((item) => Number(item.code) === Number(code));
            if (!customer) return;
            const balance = Number(customer.balanceBill || 0);
            if (balance > 0) {
                return showToast(`हा ग्राहक हटवण्यापूर्वी बाकी बिल जमा करा. सध्याची बाकी ${money(balance)} आहे.`, 'danger');
            }
            const linkedSales = sales.filter((sale) => sale.saleCategory === 'रजिस्टर ग्राहक'
                && Number(sale.customerCode ?? String(sale.buyerName || '').split(' - ')[0]) === Number(code)).length;
            const linkedPayments = custTransactions.filter((transaction) => Number(transaction.custCode) === Number(code)).length;
            const warning = `ग्राहक ${customer.code} - ${customer.name} यांची नोंद हटवायची आहे का? जुनी विक्री (${linkedSales}) आणि बिल जमा नोंदी (${linkedPayments}) अहवालात जतन राहतील. बाकी बिल शिल्लक नाही. ही कृती परत करता येणार नाही.`;
            if (!confirmed) return openRecordDeleteDialog(warning, () => deleteSaleCustomer(code, true));
            saleCustomers = saleCustomers.filter((item) => Number(item.code) !== Number(code));
            localStorage.setItem(STORAGE_KEY_SALE_CUSTOMERS, JSON.stringify(saleCustomers));
            saleCustomerDropdownSignature = '';
            resetRetailSaleFormForRemovedCustomer(code);
            populateSaleCustomerDropdowns();
            renderSaleCustomersTable();
            showSelectedCustBalanceInfo();
            renderIndividualCustomerReport();
            showToast('दूध विक्री ग्राहक यादीतून हटवला. व्यवहार नोंदी जतन आहेत.', 'warning');
        }

        function filterSaleCustomerTable() {
            const q = document.getElementById('sale-customer-search').value.toLowerCase();
            document.querySelectorAll('#sale-customer-table-tbody tr').forEach(r => {
                r.style.display = r.innerText.toLowerCase().includes(q) ? '' : 'none';
            });
        }

        function filterRegisterSaleCustomerOptions(searchTerm = '') {
            const select = document.getElementById('reg-sale-farmer-select');
            if (!select) return;
            const query = String(searchTerm || '').trim().toLocaleLowerCase();
            const selectedCode = select.value;
            const matches = saleCustomers.filter((customer) => {
                const searchable = [customer.code, customer.name, customer.phone]
                    .map((value) => String(value || '').toLocaleLowerCase());
                return !query || searchable.some((value) => value.includes(query));
            });
            const placeholder = query && matches.length === 0
                ? 'जुळणारा ग्राहक नाही'
                : '-- दूध विक्री ग्राहक निवडा --';
            const options = matches.map((customer) => {
                const label = `${customer.code} - ${customer.name} (बाकी: ₹${Number(customer.balanceBill || 0).toFixed(0)})`;
                return `<option value="${escapeHtml(String(customer.code))}">${escapeHtml(label)}</option>`;
            }).join('');
            select.innerHTML = `<option value="">${placeholder}</option>${options}`;
            const exactCodeMatch = saleCustomers.find((customer) => String(customer.code).toLocaleLowerCase() === query);
            if (exactCodeMatch && matches.includes(exactCodeMatch)) {
                select.value = String(exactCodeMatch.code);
            } else if (matches.some((customer) => String(customer.code) === String(selectedCode))) {
                select.value = selectedCode;
            }
        }

        function populateSaleCustomerDropdowns() {
            const regSaleSelect = document.getElementById('reg-sale-farmer-select');
            const sel2 = document.getElementById('pay-bill-cust-select');
            const sel3 = document.getElementById('report-cust-select');
            const selects = [regSaleSelect, sel2, sel3].filter(Boolean);
            const signature = saleCustomers.map((customer) => `${customer.code}\u0000${customer.name}\u0000${Number(customer.balanceBill || 0)}`).join('\u0001');

            if (signature !== saleCustomerDropdownSignature) {
                const selectedValues = selects.map((select) => select.value);
                const options = saleCustomers.map((customer) => {
                    const code = escapeHtml(String(customer.code));
                    const label = `${customer.code} - ${customer.name} (बाकी: ₹${Number(customer.balanceBill || 0).toFixed(0)})`;
                    return `<option value="${code}">${escapeHtml(label)}</option>`;
                }).join('');
                const html = `<option value="">-- दूध विक्री ग्राहक निवडा --</option>${options}`;
                selects.forEach((select, index) => {
                    select.innerHTML = html;
                    const previousValue = selectedValues[index];
                    if (saleCustomers.some((customer) => String(customer.code) === previousValue)) {
                        select.value = previousValue;
                    }
                });
                saleCustomerDropdownSignature = signature;
            }

            if (regSaleSelect) {
                filterRegisterSaleCustomerOptions(document.getElementById('reg-sale-customer-search')?.value || '');
            }
        }

        function showSelectedCustBalanceInfo() {
            const code = parseInt(document.getElementById('pay-bill-cust-select').value);
            const customer = saleCustomers.find(c => Number(c.code) === Number(code));
            const infoBox = document.getElementById('pay-bill-bal-info');
            const balVal = document.getElementById('pay-bill-current-bal-val');

            if (customer && infoBox && balVal) {
                balVal.innerText = '₹ ' + (customer.balanceBill || 0).toFixed(2);
                infoBox.classList.remove('hidden');
            } else if (infoBox) {
                infoBox.classList.add('hidden');
            }
        }

        function saveCustomerBillPayment(event) {
            event.preventDefault();
            const code = parseInt(document.getElementById('pay-bill-cust-select').value);
            const customer = saleCustomers.find(c => c.code === code);
            if (!customer) return showToast("कृपया वैध ग्राहक निवडा", "danger");

            const payAmount = parseFloat(document.getElementById('pay-bill-amount-input').value) || 0;
            const note = document.getElementById('pay-bill-note-input').value || 'बिल जमा';

            if (payAmount <= 0) return showToast("कृपया वैध जमा रक्कम टाका!", "danger");

            customer.paidBill = (customer.paidBill || 0) + payAmount;
            customer.balanceBill = Math.max(0, (customer.balanceBill || 0) - payAmount);
            localStorage.setItem(STORAGE_KEY_SALE_CUSTOMERS, JSON.stringify(saleCustomers));

            const date = new Date().toLocaleDateString('en-GB');
            custTransactions.push({
                id: Date.now(),
                custCode: code,
                date,
                type: 'बिल जमा',
                liters: 0,
                milkType: '-',
                rate: 0,
                amount: payAmount,
                note
            });
            localStorage.setItem(STORAGE_KEY_CUST_TRANSACTIONS, JSON.stringify(custTransactions));

            renderSaleCustomersTable();
            renderIndividualCustomerReport();
            showSelectedCustBalanceInfo();
            showToast("ग्राहकाचे बिल यशस्वीरित्या जमा झाले!", "success");

            document.getElementById('pay-bill-amount-input').value = '';
            document.getElementById('pay-bill-note-input').value = '';
        }

        function renderIndividualCustomerReport() {
            return generateIndividualCustomerReport();
        }

        function generateIndividualCustomerReport() {
            const selectElem = document.getElementById('report-cust-select');
            if (!selectElem) return;

            const code = parseInt(selectElem.value) || (saleCustomers[0] ? saleCustomers[0].code : null);
            if (code && selectElem.value != code) {
                selectElem.value = code;
            }
            const customer = saleCustomers.find(c => c.code === code);
            const tbody = document.getElementById('indiv-cust-history-tbody');
            if (!tbody) return;
            const from = toIsoDate(document.getElementById('indiv-report-from')?.value);
            const to = toIsoDate(document.getElementById('indiv-report-to')?.value);
            if (!from || !to || from > to) {
                showToast('अहवालासाठी योग्य पासून आणि पर्यंत तारीख निवडा.', 'danger');
                return null;
            }
            const range = { from, to, label: from === to ? from : `${from} ते ${to}` };
            if (!customer) {
                document.getElementById('report-cust-total-bill').innerText = '₹ 0.00';
                document.getElementById('report-cust-paid-bill').innerText = '₹ 0.00';
                document.getElementById('report-cust-balance-bill').innerText = '₹ 0.00';
                tbody.innerHTML = '<tr><td colspan="6" class="p-4 text-center text-gray-400">माहिती उपलब्ध नाही</td></tr>';
                individualCustomerReportCache = null;
                return null;
            }
            const customerSales = uniqueRecords(sales.filter((sale) => sale.saleCategory === 'रजिस्टर ग्राहक'
                && Number(sale.customerCode ?? String(sale.buyerName || '').split(' - ')[0]) === Number(code)));
            const customerPayments = uniqueRecords(custTransactions.filter((transaction) => Number(transaction.custCode) === Number(code) && transaction.type === 'बिल जमा'));
            const periodSales = customerSales.filter((sale) => inReportRange(sale, range));
            const periodPayments = customerPayments.filter((transaction) => inReportRange(transaction, range));
            const totalBill = periodSales.reduce((total, sale) => total + Number(sale.total || 0), 0);
            const cashPaid = periodSales.filter((sale) => sale.payMode !== 'Credit').reduce((total, sale) => total + Number(sale.total || 0), 0);
            const payments = periodPayments.reduce((total, transaction) => total + Number(transaction.amount || 0), 0);
            const balanceAtEnd = Number(customer.balanceBill || 0)
                - customerSales.filter((sale) => toIsoDate(sale.date) > range.to && sale.payMode === 'Credit').reduce((total, sale) => total + Number(sale.total || 0), 0)
                + customerPayments.filter((transaction) => toIsoDate(transaction.date) > range.to).reduce((total, transaction) => total + Number(transaction.amount || 0), 0);
            document.getElementById('report-cust-total-bill').innerText = money(totalBill);
            document.getElementById('report-cust-paid-bill').innerText = money(cashPaid + payments);
            document.getElementById('report-cust-balance-bill').innerText = money(Math.max(0, balanceAtEnd));

            const transactions = [
                ...periodSales.map((sale) => ({
                    id: `sale-${sale.id}`, sourceId: sale.id, sourceType: 'sale', date: sale.date, type: 'दूध विक्री', liters: Number(sale.liters || 0),
                    amount: Number(sale.total || 0), note: sale.payMode === 'Credit' ? 'उधारी विक्री' : 'रोख विक्री', payment: false,
                })),
                ...periodPayments.map((transaction) => ({
                    id: `payment-${transaction.id}`, sourceId: transaction.id, sourceType: 'payment', date: transaction.date, type: transaction.type, liters: 0,
                    amount: Number(transaction.amount || 0), note: transaction.note || '-', payment: true,
                })),
            ].sort((a, b) => toIsoDate(b.date).localeCompare(toIsoDate(a.date)));
            tbody.innerHTML = '';
            if (transactions.length === 0) {
                tbody.innerHTML = '<tr><td colspan="6" class="p-4 text-center text-gray-400">कोणताही इतिहास उपलब्ध नाही</td></tr>';
            } else {
                transactions.forEach((transaction) => {
                    const isPayment = transaction.payment;
                    tbody.insertAdjacentHTML('beforeend', `
                        <tr class="hover:bg-gray-50">
                            <td class="p-2.5 text-xs text-gray-600">${escapeHtml(transaction.date || '-')}</td>
                            <td class="p-2.5"><span class="px-2 py-0.5 text-xs rounded font-bold ${isPayment ? 'bg-green-100 text-green-800' : 'bg-blue-100 text-blue-800'}">${escapeHtml(transaction.type)}</span></td>
                            <td class="p-2.5 text-xs font-bold">${transaction.liters > 0 ? `${transaction.liters.toFixed(2)} L` : '-'}</td>
                            <td class="p-2.5 text-xs font-bold ${isPayment ? 'text-green-700' : 'text-gray-900'}">${money(transaction.amount)}</td>
                            <td class="p-2.5 text-xs text-gray-500">${escapeHtml(transaction.note)}</td>
                            <td class="p-2.5 text-center">
                                <button data-onclick="deleteCustomerHistoryEntry('${transaction.sourceType}','${escapeHtml(String(transaction.sourceId))}')" class="rounded border border-red-200 px-2 py-1 text-red-600 hover:bg-red-50 hover:text-red-800" title="व्यवहार हटवा" aria-label="ग्राहक व्यवहार हटवा"><i class="fa-solid fa-trash"></i></button>
                            </td>
                        </tr>`);
                });
            }
            individualCustomerReportCache = { customer, range, transactions, totalBill, paid: cashPaid + payments, balance: Math.max(0, balanceAtEnd) };
            return individualCustomerReportCache;
        }

        function deleteCustomerHistoryEntry(sourceType, sourceId, confirmed = false) {
            if (sourceType === 'sale') return deleteSaleRecord(sourceId);
            if (sourceType !== 'payment') return;
            const transaction = custTransactions.find((item) => String(item.id) === String(sourceId));
            if (!transaction) return;
            const customer = saleCustomers.find((item) => Number(item.code) === Number(transaction.custCode));
            const warning = `ग्राहक बिल जमा नोंद हटवायची आहे का? ${transaction.date || ''} · ${money(transaction.amount)}. ग्राहकाचे जमा बिल कमी होईल आणि बाकी बिल वाढेल. ही कृती परत करता येणार नाही.`;
            if (!confirmed) return openRecordDeleteDialog(warning, () => deleteCustomerHistoryEntry(sourceType, sourceId, true));
            resetCustomerPaymentFormIfMatches(transaction);
            custTransactions = custTransactions.filter((item) => String(item.id) !== String(sourceId));
            localStorage.setItem(STORAGE_KEY_CUST_TRANSACTIONS, JSON.stringify(custTransactions));
            if (customer) {
                const amount = Number(transaction.amount || 0);
                customer.paidBill = Math.max(0, Number(customer.paidBill || 0) - amount);
                customer.balanceBill = Number(customer.balanceBill || 0) + amount;
                localStorage.setItem(STORAGE_KEY_SALE_CUSTOMERS, JSON.stringify(saleCustomers));
                saleCustomerDropdownSignature = '';
                populateSaleCustomerDropdowns();
                renderSaleCustomersTable();
                showSelectedCustBalanceInfo();
            }
            renderIndividualCustomerReport();
            renderComprehensiveReport();
            showToast('बिल जमा नोंद हटवली. ग्राहकाची बाकी दुरुस्त केली.', 'warning');
        }

        function exportIndividualCustomerReportPdf() {
            const report = generateIndividualCustomerReport();
            if (!report) return;
            const header = ['तारीख', 'व्यवहार प्रकार', 'दूध (लि.)', 'रक्कम ₹', 'टीप'];
            const rows = report.transactions.map((transaction) => [
                transaction.date || '-', transaction.type, transaction.liters > 0 ? `${transaction.liters.toFixed(2)} लि.` : '—',
                money(transaction.amount), transaction.note || '—',
            ]);
            const table = `<table style="width:100%;border-collapse:collapse;table-layout:fixed;font-family:Inter,sans-serif;font-size:12.5px;line-height:1.35;color:#111">
                <thead><tr>${header.map((value) => `<th style="border:1px solid #64748b;padding:8px;background:#eaf3f6;text-align:left">${escapeHtml(value)}</th>`).join('')}</tr></thead>
                <tbody>${rows.length ? rows.map((row) => `<tr>${row.map((value) => `<td style="border:1px solid #64748b;padding:8px;vertical-align:top;overflow-wrap:anywhere">${escapeHtml(value)}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="5" style="border:1px solid #64748b;padding:12px;text-align:center">निवडलेल्या कालावधीत नोंदी उपलब्ध नाहीत</td></tr>`}</tbody>
            </table>`;
            const summary = `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px;font-size:12.5px">
                <div style="border:1px solid #bfdbfe;padding:8px"><strong>एकूण खरेदी बिल:</strong> ${money(report.totalBill)}</div>
                <div style="border:1px solid #bbf7d0;padding:8px"><strong>एकूण जमा:</strong> ${money(report.paid)}</div>
                <div style="border:1px solid #fecaca;padding:8px"><strong>पर्यंतची बाकी:</strong> ${money(report.balance)}</div>
            </div>`;
            printA4Report(`ग्राहक विक्री व बिल जमा अहवाल — ${report.customer.name}`, report.range.label, summary + table);
        }

        function calcWholeDairyTotal() {
            const l = parseFloat(document.getElementById('whole-dairy-liters').value) || 0;
            const r = parseFloat(document.getElementById('whole-dairy-rate').value) || 0;
            document.getElementById('whole-dairy-total').value = (l * r).toFixed(2);
        }

        function isCowMilkType(value) {
            return /गाय|cow/i.test(String(value || ''));
        }

        function setDefaultWholeDairySaleDate() {
            const input = document.getElementById('whole-dairy-sale-date');
            if (!input) return localDateIso(new Date());
            const today = localDateIso(new Date());
            const year = window.gayatriCurrentFinancialYear;
            const startDate = toIsoDate(year?.start_date);
            const endDate = toIsoDate(year?.end_date);
            const maxDate = endDate && endDate < today ? endDate : today;
            input.min = startDate || '';
            input.max = maxDate;
            if (!input.value || (startDate && input.value < startDate) || (endDate && input.value > endDate) || input.value > today) {
                input.value = startDate && today < startDate ? startDate : maxDate;
            }
            return input.value;
        }

        function selectedWholeDairySaleDate() {
            const input = document.getElementById('whole-dairy-sale-date');
            return toIsoDate(input?.value) || localDateIso(new Date());
        }

        function handleWholeDairySaleDateChange() {
            const date = selectedWholeDairySaleDate();
            const input = document.getElementById('whole-dairy-sale-date');
            const year = window.gayatriCurrentFinancialYear;
            const startDate = toIsoDate(year?.start_date);
            const endDate = toIsoDate(year?.end_date);
            const today = localDateIso(new Date());
            if (!date || date > today || (startDate && date < startDate) || (endDate && date > endDate)) {
                setDefaultWholeDairySaleDate();
                return showToast('निवडलेली तारीख चालू आर्थिक वर्षात आणि आजच्या तारखेपर्यंत असावी. मागील आर्थिक वर्षासाठी आधी ते वर्ष निवडा.', 'danger');
            }
            if (input) input.value = date;
            const reportFilter = document.getElementById('whole-report-filter');
            if (reportFilter) reportFilter.value = 'date';
            renderMilkStock();
            renderWholeDairyReport();
        }

        function uniqueRecords(records) {
            const seen = new Set();
            return records.filter((record) => {
                const key = record?.id == null ? JSON.stringify(record) : String(record.id);
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
            });
        }

        function normalizeMilkShift(value) {
            const shift = String(value || '').trim();
            if (/सकाळ|morning/i.test(shift)) return 'morning';
            if (/संध्याकाळ|evening/i.test(shift)) return 'evening';
            return '';
        }

        function calculateCurrentShiftMilkStock(selectedDate = selectedWholeDairySaleDate()) {
            const stock = { cow: 0, buffalo: 0 };
            const date = toIsoDate(selectedDate);
            const activeShift = normalizeMilkShift(currentShift);
            const belongsToCurrentShift = (record) => toIsoDate(record.date) === date
                && normalizeMilkShift(record.shift) === activeShift;
            const add = (record, multiplier) => {
                const kind = isCowMilkType(record.milkType) ? 'cow' : 'buffalo';
                stock[kind] += Number(record.liters || 0) * multiplier;
            };
            uniqueRecords(collections.filter(belongsToCurrentShift)).forEach((record) => add(record, 1));
            uniqueRecords(sales.filter(belongsToCurrentShift)).forEach((record) => add(record, -1));
            uniqueRecords(wholeDairySales.filter((record) => record.isCarryForward !== true && belongsToCurrentShift(record)))
                .forEach((record) => add(record, -1));
            return { cow: Math.max(0, stock.cow), buffalo: Math.max(0, stock.buffalo) };
        }

        function renderMilkStock() {
            const cowTarget = document.getElementById('whole-milk-stock-cow');
            const buffaloTarget = document.getElementById('whole-milk-stock-buffalo');
            if (!cowTarget || !buffaloTarget) return;
            const date = setDefaultWholeDairySaleDate();
            const stock = calculateCurrentShiftMilkStock(date);
            cowTarget.textContent = `${stock.cow.toFixed(2)} लि.`;
            buffaloTarget.textContent = `${stock.buffalo.toFixed(2)} लि.`;
            const context = document.getElementById('whole-stock-context');
            if (context) context.textContent = `उपलब्ध दूध · ${date.split('-').reverse().join('/')} · ${currentShift} सत्र`;
        }

        function populateWholeDairyPartners(selectedId = '') {
            const select = document.getElementById('whole-dairy-name');
            if (!select) return;
            let changed = false;
            const knownNames = new Set(wholeDairyPartners.map((partner) => partner.name));
            wholeDairySales.forEach((sale) => {
                if (sale.buyerName && !knownNames.has(sale.buyerName)) {
                    const partner = { id: sale.partnerId || `legacy-${sale.id}`, name: sale.buyerName, phone: '' };
                    wholeDairyPartners.push(partner);
                    knownNames.add(partner.name);
                    changed = true;
                }
            });
            wholeDairyPartners.forEach((partner) => {
                if (partner.creditBalance == null) {
                    partner.creditBalance = wholeDairySales
                        .filter((sale) => String(sale.partnerId) === String(partner.id) && sale.payType === 'Credit' && sale.isPaid !== true)
                        .reduce((total, sale) => total + Number(sale.total || 0), 0);
                    changed = true;
                }
            });
            select.innerHTML = '<option value="">खरेदीदार निवडा</option>' + wholeDairyPartners
                .map((partner) => `<option value="${escapeHtml(partner.id)}">${escapeHtml(partner.name)}</option>`).join('');
            if (selectedId) select.value = String(selectedId);
            if (changed) localStorage.setItem(STORAGE_KEY_WHOLE_DAIRY_PARTNERS, JSON.stringify(wholeDairyPartners));
        }

        function openWholeBuyerModal() {
            document.getElementById('whole-buyer-form').reset();
            document.getElementById('whole-buyer-modal').classList.remove('hidden');
        }

        function closeWholeBuyerModal() {
            document.getElementById('whole-buyer-modal').classList.add('hidden');
        }

        function saveWholeBuyer(event) {
            event.preventDefault();
            const name = document.getElementById('whole-buyer-name').value.trim();
            const phone = document.getElementById('whole-buyer-phone').value.trim();
            if (!name) return showToast('खरेदीदाराचे नाव भरा.', 'danger');
            if (wholeDairyPartners.some((partner) => partner.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
                return showToast('या नावाचा खरेदीदार आधीच आहे.', 'warning');
            }
            const partner = { id: Date.now(), name, phone, creditBalance: 0 };
            wholeDairyPartners.push(partner);
            localStorage.setItem(STORAGE_KEY_WHOLE_DAIRY_PARTNERS, JSON.stringify(wholeDairyPartners));
            populateWholeDairyPartners(partner.id);
            closeWholeBuyerModal();
            showToast('नवीन खरेदीदार जतन केला.', 'success');
        }

        function saveWholeDairySale(event) {
            event.preventDefault();
            const partnerId = document.getElementById('whole-dairy-name').value;
            const partner = wholeDairyPartners.find((item) => String(item.id) === String(partnerId));
            const buyerName = partner?.name || '';
            const milkType = document.getElementById('whole-dairy-milk-type').value;
            const payType = document.getElementById('whole-dairy-pay-type').value;
            const liters = parseFloat(document.getElementById('whole-dairy-liters').value) || 0;
            const rate = parseFloat(document.getElementById('whole-dairy-rate').value) || 0;
            const total = liters * rate;
            const saleDate = selectedWholeDairySaleDate();
            const year = window.gayatriCurrentFinancialYear;
            const startDate = toIsoDate(year?.start_date);
            const endDate = toIsoDate(year?.end_date);
            const today = localDateIso(new Date());

            if (!buyerName || liters <= 0 || rate <= 0) {
                return showToast("कृपया सर्व तपशील योग्यरित्या भरा!", "danger");
            }
            if (!saleDate || saleDate > today || (startDate && saleDate < startDate) || (endDate && saleDate > endDate)) {
                return showToast('विक्री तारीख चालू आर्थिक वर्षाच्या मर्यादेत आणि आजच्या तारखेपर्यंत निवडा.', 'danger');
            }

            const kind = isCowMilkType(milkType) ? 'cow' : 'buffalo';
            const available = calculateCurrentShiftMilkStock(saleDate)[kind];
            if (liters > available + 1e-9) {
                const milkName = kind === 'cow' ? 'गाय' : 'म्हैस';
                return showToast(`अपुरे दूध (Insufficient milk): ${saleDate.split('-').reverse().join('/')} ${currentShift} सत्रात ${milkName} दूध ${available.toFixed(2)} लि. उपलब्ध आहे; ${liters.toFixed(2)} लि. विक्री करता येणार नाही.`, 'danger');
            }

            const record = {
                id: Date.now(),
                date: saleDate.split('-').reverse().join('/'),
                shift: currentShift,
                partnerId,
                buyerName,
                milkType,
                payType,
                liters,
                rate,
                total,
                isPaid: payType === 'Cash',
                paidAt: payType === 'Cash' ? new Date().toISOString() : null,
                isCarryForward: false
            };

            wholeDairySales.push(record);
            if (payType === 'Credit' && partner) {
                partner.creditBalance = Number(partner.creditBalance || 0) + total;
                localStorage.setItem(STORAGE_KEY_WHOLE_DAIRY_PARTNERS, JSON.stringify(wholeDairyPartners));
            }
            localStorage.setItem(STORAGE_KEY_WHOLE_DAIRY_SALES, JSON.stringify(wholeDairySales));

            renderWholeDairyReport();
            renderMilkStock();
            renderComprehensiveReport();
            showToast("होल डेअरी विक्री यशस्वीरित्या नोंदवली!", "success");

            document.getElementById('whole-dairy-name').value = '';
            document.getElementById('whole-dairy-liters').value = '';
            document.getElementById('whole-dairy-rate').value = '';
            document.getElementById('whole-dairy-total').value = '';
        }

        function renderWholeDairyReport() {
            const filter = document.getElementById('whole-report-filter') ? document.getElementById('whole-report-filter').value : 'today';
            const tbody = document.getElementById('whole-dairy-table-tbody');
            if (!tbody) return;

            const today = new Date().toLocaleDateString('en-GB');
            const currentMonthYear = new Date().toLocaleDateString('en-GB').substring(3);

            let filtered = wholeDairySales;
            if (filter === 'today') {
                filtered = wholeDairySales.filter(s => s.date === today);
            } else if (filter === 'date') {
                const selectedDate = selectedWholeDairySaleDate();
                filtered = wholeDairySales.filter(s => toIsoDate(s.date) === selectedDate);
            } else if (filter === 'month') {
                filtered = wholeDairySales.filter(s => s.date && s.date.endsWith(currentMonthYear));
            } else if (filter === 'pending') {
                filtered = wholeDairySales.filter(s => s.payType === 'Credit' && s.isPaid !== true);
            }

            const periodSales = filtered.filter((sale) => sale.isCarryForward !== true);
            let cashL = 0, cashA = 0, creditL = 0, creditA = 0;
            periodSales.forEach(s => {
                if (s.payType === 'Cash') { cashL += s.liters; cashA += s.total; }
                else { creditL += s.liters; creditA += s.total; }
            });

            document.getElementById('whole-report-cash-liters').innerText = cashL.toFixed(1) + ' L';
            document.getElementById('whole-report-cash-amount').innerText = '₹ ' + cashA.toFixed(2);
            document.getElementById('whole-report-credit-liters').innerText = creditL.toFixed(1) + ' L';
            document.getElementById('whole-report-credit-amount').innerText = '₹ ' + creditA.toFixed(2);

            tbody.innerHTML = '';
            if (filtered.length === 0) {
                tbody.innerHTML = '<tr><td colspan="8" class="p-4 text-center text-gray-400">कोणत्याही नोंदी आढळल्या नाहीत</td></tr>';
                return;
            }

            filtered.slice().reverse().forEach(s => {
                const paid = s.payType === 'Cash' || s.isPaid === true;
                const paidBadge = paid ? '<span class="text-xs font-bold text-emerald-700">जमा</span>' : '<span class="text-xs font-bold text-amber-700">बाकी</span>';
                const saleId = String(s.id).replace(/[^A-Za-z0-9_-]/g, '');
                const paymentAction = s.payType === 'Credit' && !paid
                    ? `<button data-onclick="markWholeSalePaid('${saleId}')" class="whitespace-nowrap rounded bg-emerald-700 px-2 py-1 text-xs font-bold text-white"><i class="fa-solid fa-circle-check mr-1"></i>जमा करा</button>`
                    : paidBadge;
                tbody.insertAdjacentHTML('beforeend', `
                    <tr class="hover:bg-gray-50">
                        <td class="p-3 text-xs text-gray-600">${s.date}</td>
                        <td class="p-3 font-semibold text-gray-800">${escapeHtml(s.buyerName)}${s.isCarryForward ? '<small class="ml-2 rounded bg-orange-100 px-1.5 py-0.5 text-[10px] text-orange-800">मागील वर्षाची बाकी</small>' : ''}</td>
                        <td class="p-3"><span class="px-2 py-0.5 rounded text-xs font-bold ${s.milkType === 'गाय' ? 'bg-amber-100 text-amber-800' : 'bg-blue-100 text-blue-800'}">${s.milkType}</span></td>
                        <td class="p-3"><span class="px-2 py-0.5 rounded text-xs font-bold ${s.payType === 'Cash' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">${s.payType === 'Cash' ? 'रोख' : 'उधारी'}</span></td>
                        <td class="p-3 font-bold">${s.liters.toFixed(1)} L</td>
                        <td class="p-3 text-xs">₹${s.rate.toFixed(2)}</td>
                        <td class="p-3 font-extrabold text-right text-teal-800">₹ ${s.total.toFixed(2)}</td>
                        <td class="p-2 text-right"><div class="flex items-center justify-end gap-2"><button data-onclick="exportWholeDairyPdfById('${saleId}')" class="whitespace-nowrap rounded bg-[#1a5f7a] px-2 py-1 text-xs font-bold text-white"><i class="fa-solid fa-file-pdf mr-1"></i>PDF</button>${paymentAction}<button data-onclick="deleteWholeDairySale('${saleId}')" class="whitespace-nowrap rounded border border-red-200 px-2 py-1 text-xs font-bold text-red-700 hover:bg-red-50" title="विक्री नोंद हटवा" aria-label="होल डेअरी विक्री हटवा"><i class="fa-solid fa-trash"></i></button></div></td>
                    </tr>
                `);
            });
        }

        function markWholeSalePaid(saleId) {
            const sale = wholeDairySales.find((item) => String(item.id) === String(saleId));
            if (!sale || sale.payType !== 'Credit' || sale.isPaid) return;
            sale.isPaid = true;
            sale.paidAt = new Date().toISOString();
            const partner = wholeDairyPartners.find((item) => String(item.id) === String(sale.partnerId) || item.name === sale.buyerName);
            if (partner) {
                partner.creditBalance = Math.max(0, Number(partner.creditBalance || 0) - Number(sale.total || 0));
                localStorage.setItem(STORAGE_KEY_WHOLE_DAIRY_PARTNERS, JSON.stringify(wholeDairyPartners));
            }
            localStorage.setItem(STORAGE_KEY_WHOLE_DAIRY_SALES, JSON.stringify(wholeDairySales));
            renderWholeDairyReport();
            showToast('उधारी विक्री जमा म्हणून नोंदवली.', 'success');
        }

        function deleteWholeDairySale(saleId, confirmed = false) {
            if (!window.gayatriIsAdmin) return showToast('या विभागासाठी प्रशासक प्रवेश आवश्यक आहे.', 'danger');
            const sale = wholeDairySales.find((item) => String(item.id) === String(saleId));
            if (!sale) return;
            const warning = `होल डेअरी विक्री नोंद हटवायची आहे का? ${sale.date || ''} · ${sale.buyerName || ''} · ${money(sale.total)}. ही नोंद हटवल्यावर दूध साठा आणि अहवाल दुरुस्त होतील. ही कृती परत करता येणार नाही.`;
            if (!confirmed) return openRecordDeleteDialog(warning, () => deleteWholeDairySale(saleId, true));

            resetWholeDairyFormIfMatches(sale);
            if (sale.payType === 'Credit' && sale.isPaid !== true) {
                const partner = wholeDairyPartners.find((item) => String(item.id) === String(sale.partnerId) || item.name === sale.buyerName);
                if (partner) {
                    partner.creditBalance = Math.max(0, Number(partner.creditBalance || 0) - Number(sale.total || 0));
                    localStorage.setItem(STORAGE_KEY_WHOLE_DAIRY_PARTNERS, JSON.stringify(wholeDairyPartners));
                }
            }
            wholeDairySales = wholeDairySales.filter((item) => String(item.id) !== String(saleId));
            localStorage.setItem(STORAGE_KEY_WHOLE_DAIRY_SALES, JSON.stringify(wholeDairySales));
            renderWholeDairyReport();
            renderMilkStock();
            renderComprehensiveReport();
            showToast('होल डेअरी विक्री नोंद हटवली.', 'warning');
        }

        function exportWholeDairyPdfById(saleId) {
            const sale = wholeDairySales.find((item) => String(item.id) === String(saleId));
            if (!sale) return;
            const status = sale.payType === 'Cash' || sale.isPaid ? 'जमा' : 'उधारी बाकी';
            const rows = [
                ['तारीख', sale.date], ...(sale.originalSaleDate ? [['मूळ विक्री तारीख', sale.originalSaleDate]] : []), ['डेअरी / खरेदीदाराचे नाव', sale.buyerName], ['नोंदीचा प्रकार', sale.isCarryForward ? 'मागील वर्षातून पुढे आलेली उधारी' : 'दूध विक्री'], ['दूध प्रकार', sale.milkType],
                ['पेमेंट प्रकार', sale.payType === 'Cash' ? 'रोख' : 'उधारी'], ['पेमेंट स्थिती', status],
                ['लिटर', `${Number(sale.liters || 0).toFixed(1)} L`], ['दर', `₹ ${Number(sale.rate || 0).toFixed(2)}`],
                ['एकूण रक्कम', `₹ ${Number(sale.total || 0).toFixed(2)}`],
            ];
            printA4Report(`होल डेअरी विक्री पावती`, sale.date, reportKeyValueTable(rows));
        }

        function saveExpense(event) {
            event.preventDefault();
            const dateVal = document.getElementById('exp-date').value;
            const shift = document.getElementById('exp-shift').value;
            const category = document.getElementById('exp-category').value;
            const amount = parseFloat(document.getElementById('exp-amount').value) || 0;
            const payMode = document.getElementById('exp-pay-mode').value;
            const note = document.getElementById('exp-note').value;

            if (amount <= 0) return showToast("कृपया वैध खर्च रक्कम प्रविष्ट करा", "danger");

            let formattedDate = dateVal;
            if (dateVal && dateVal.includes('-')) {
                const parts = dateVal.split('-');
                if (parts.length === 3) {
                    formattedDate = `${parts[2]}/${parts[1]}/${parts[0]}`;
                }
            }

            const record = {
                id: Date.now(),
                date: formattedDate,
                shift,
                category,
                amount,
                payMode,
                note
            };

            expenses.push(record);
            localStorage.setItem(STORAGE_KEY_EXPENSES, JSON.stringify(expenses));

            renderExpenseLog();
            showToast("खर्च यशस्वीरित्या नोंदवला गेला!", "success");

            document.getElementById('exp-amount').value = '';
            document.getElementById('exp-note').value = '';
        }

        function renderExpenseLog() {
            if (localStorage.getItem(STORAGE_KEY_EXPENSES)) {
                expenses = JSON.parse(localStorage.getItem(STORAGE_KEY_EXPENSES));
            }
            const tbody = document.getElementById('expense-table-tbody');
            const totalDisplay = document.getElementById('exp-total-display');
            if (!tbody) return;

            tbody.innerHTML = '';
            let grandTotal = 0;

            if (expenses.length === 0) {
                tbody.innerHTML = '<tr><td colspan="6" class="p-4 text-center text-gray-400">कोणताही खर्च नोंदवलेला नाही</td></tr>';
                if (totalDisplay) totalDisplay.innerText = '₹ 0.00';
                return;
            }

            expenses.slice().reverse().forEach(exp => {
                grandTotal += exp.amount;
                tbody.insertAdjacentHTML('beforeend', `
                    <tr class="hover:bg-gray-50">
                        <td class="p-2.5 text-xs text-gray-600">${exp.date} (${exp.shift})</td>
                        <td class="p-2.5 font-semibold text-gray-800 text-xs">${exp.category}</td>
                        <td class="p-2.5"><span class="px-2 py-0.5 rounded text-[10px] font-bold ${exp.payMode === 'Cash' ? 'bg-green-100 text-green-800' : 'bg-blue-100 text-blue-800'}">${exp.payMode}</span></td>
                        <td class="p-2.5 text-xs text-gray-600">${exp.note || '-'}</td>
                        <td class="p-2.5 font-bold text-red-600 text-right">₹ ${exp.amount.toFixed(2)}</td>
                        <td class="p-2.5 text-center">
                            <button data-onclick="deleteExpense('${escapeHtml(String(exp.id))}')" class="rounded border border-red-200 px-2 py-1 text-red-600 hover:bg-red-50 hover:text-red-800" title="खर्च नोंद हटवा" aria-label="खर्च नोंद हटवा"><i class="fa-solid fa-trash"></i></button>
                        </td>
                    </tr>
                `);
            });

            if (totalDisplay) totalDisplay.innerText = '₹ ' + grandTotal.toFixed(2);
        }

        function deleteExpense(id, confirmed = false) {
            const expense = expenses.find((item) => String(item.id) === String(id));
            if (!expense) return;
            const warning = `हा खर्च हटवायचा आहे का? ${expense.date || ''} · ${expense.category || ''} · ${money(expense.amount)}. दैनंदिन खर्चाचा एकूण आकडा दुरुस्त होईल. ही कृती परत करता येणार नाही.`;
            if (!confirmed) return openRecordDeleteDialog(warning, () => deleteExpense(id, true));
            resetExpenseFormIfMatches(expense);
            expenses = expenses.filter((item) => String(item.id) !== String(id));
            localStorage.setItem(STORAGE_KEY_EXPENSES, JSON.stringify(expenses));
            renderExpenseLog();
            renderComprehensiveReport();
            showToast('खर्च नोंद हटवली.', 'warning');
        }

        function collectionsForSelectedBillingPeriod() {
            const monthInput = document.getElementById('billing-month');
            if (monthInput && !monthInput.value) {
                const today = localDateIso(new Date());
                monthInput.value = today.slice(0, 7);
                const periodSelect = document.getElementById('billing-period-select');
                if (periodSelect) periodSelect.value = String(Math.min(3, Math.ceil(Number(today.slice(8, 10)) / 10)));
            }
            const month = monthInput?.value || localDateIso(new Date()).slice(0, 7);
            const period = Number(document.getElementById('billing-period-select')?.value || 1);
            const start = period === 1 ? 1 : period === 2 ? 11 : 21;
            const end = period === 1 ? 10 : period === 2 ? 20 : 31;
            return collections.filter((collection) => {
                const date = dairyDateIso(collection.date);
                if (!date || date.slice(0, 7) !== month) return false;
                const day = Number(date.slice(8, 10));
                return day >= start && day <= end;
            });
        }

        function generateBillingData() {
            const tbody = document.getElementById('billing-tbody');
            if (!tbody) return;

            tbody.innerHTML = '';
            if (farmers.length === 0) {
                tbody.innerHTML = '<tr><td colspan="7" class="text-center p-4 text-gray-500">कोणतेही उत्पादक उपलब्ध नाहीत</td></tr>';
                return;
            }

            const collectionsByFarmer = aggregateCollectionsByFarmer(collectionsForSelectedBillingPeriod());
            const rows = farmers.map(f => {
                const totals = collectionsByFarmer.get(String(f.code)) || { liters: 0, gross: 0, savings: 0, loanDeduction: 0 };
                const totalLiters = totals.liters;
                const grossBill = totals.gross;
                const savings = totals.savings;
                const loanDed = totals.loanDeduction;

                const netPayable = grossBill - (savings + loanDed);

                return `
                    <tr class="hover:bg-gray-50">
                        <td class="p-3 font-bold">${f.code}</td>
                        <td class="p-3 font-semibold">${f.name}</td>
                        <td class="p-3 font-bold">${totalLiters.toFixed(1)} L</td>
                        <td class="p-3 font-bold text-gray-800">₹${grossBill.toFixed(2)}</td>
                        <td class="p-3 font-semibold text-red-600">₹${loanDed.toFixed(2)}</td>
                        <td class="p-3 font-semibold text-emerald-700">₹${savings.toFixed(2)}</td>
                        <td class="p-3 font-extrabold text-green-700">₹${netPayable.toFixed(2)}</td>
                    </tr>
                `;
            });
            tbody.innerHTML = rows.join('');
        }

        function buildRollBillingDocument() {
            const periodSelect = document.getElementById('billing-period-select');
            const periodText = periodSelect?.options[periodSelect.selectedIndex]?.text || '';
            const month = document.getElementById('billing-month')?.value || localDateIso(new Date()).slice(0, 7);
            const byFarmer = aggregateCollectionsByFarmer(collectionsForSelectedBillingPeriod());
            const billedFarmers = farmers.map((farmer) => ({ farmer, totals: byFarmer.get(String(farmer.code)) }))
                .filter(({ totals }) => totals?.records?.length);
            if (!billedFarmers.length) return null;

            const styles = `
                .roll-print-root,.roll-print-root *{box-sizing:border-box}
                .roll-print-root{width:100%;margin:0;padding:0;background:#fff;color:#111;font:10px/1.25 "Nirmala UI","Noto Sans Devanagari",Mangal,Arial,sans-serif}
                .roll-print-root .roll-sheet{width:100%;padding:0;break-inside:auto;page-break-inside:auto}
                .roll-print-root .roll-bill{border:1px solid #334155;padding:2mm 2.5mm;margin:0 0 1mm;break-inside:avoid;page-break-inside:avoid}
                .roll-print-root .roll-heading{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:1px solid #334155;padding-bottom:1mm;margin-bottom:1mm}
                .roll-print-root .roll-heading strong{font-size:14px}.roll-print-root .roll-meta{display:grid;grid-template-columns:repeat(4,1fr);gap:1mm;margin:1mm 0 1.5mm}
                .roll-print-root table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:9px}
                .roll-print-root th,.roll-print-root td{border:1px solid #94a3b8;padding:1px 3px;text-align:left;overflow-wrap:anywhere}
                .roll-print-root th{background:#e2e8f0;font-weight:700}.roll-print-root .num{text-align:right}
                .roll-print-root .roll-totals{display:flex;justify-content:space-between;gap:2mm;flex-wrap:wrap;margin-top:1.5mm;font-weight:700}
                .roll-print-root .roll-signatures{display:flex;justify-content:space-between;margin-top:2mm;font-size:9px}
                .roll-print-root .roll-summary-title{font-size:14px;font-weight:800;margin:0 0 2mm}
            `;
            const billMarkup = ({ farmer, totals }) => {
                const rows = totals.records.slice().sort((a, b) => String(dairyDateIso(a.date)).localeCompare(String(dairyDateIso(b.date)))
                    || String(a.shift || '').localeCompare(String(b.shift || '')));
                const savings = Number(totals.savings || 0);
                const loan = Number(totals.loanDeduction || 0);
                const net = Number(totals.gross || 0) - savings - loan;
                return `<article class="roll-bill">
                    <div class="roll-heading"><strong>गायत्री दूध संकलन · शिराळा</strong><span>१०-दिवसांचे दूध बिल · ${escapeHtml(periodText)} · ${escapeHtml(month)}</span></div>
                    <div class="roll-meta"><span>कोड: <b>${escapeHtml(farmer.code)}</b></span><span>उत्पादक: <b>${escapeHtml(farmer.name)}</b></span><span>मोबाईल: ${escapeHtml(farmer.phone || '-')}</span><span>दूध प्रकार: ${escapeHtml(farmer.milkType || '-')}</span></div>
                    <table><thead><tr><th>तारीख</th><th>सत्र</th><th>दूध</th><th class="num">लिटर</th><th>FAT / SNF</th><th class="num">दर ₹</th><th class="num">रक्कम ₹</th></tr></thead><tbody>
                    ${rows.map((row) => `<tr><td>${escapeHtml(row.date || '')}</td><td>${escapeHtml(row.shift || '')}</td><td>${escapeHtml(row.milkType || '')}</td><td class="num">${Number(row.liters || 0).toFixed(1)}</td><td>${Number(row.fat || 0).toFixed(1)} / ${Number(row.snf || 0).toFixed(1)}</td><td class="num">${Number(row.rate || 0).toFixed(2)}</td><td class="num">${Number(row.gross || 0).toFixed(2)}</td></tr>`).join('')}
                    </tbody></table>
                    <div class="roll-totals"><span>दूध: ${Number(totals.liters || 0).toFixed(1)} L</span><span>एकूण: ${money(totals.gross)}</span><span>कर्ज कपात: ${money(loan)}</span><span>बचत कपात: ${money(savings)}</span><span>निव्वळ देय: ${money(net)}</span></div>
                    <div class="roll-signatures"><span>उत्पादकाची सही: ______________</span><span>डेअरी सही: ______________</span></div>
                </article>`;
            };
            const bills = billedFarmers.map(billMarkup).join('');
            const summaryRows = billedFarmers.map(({ farmer, totals }) => {
                const savings = Number(totals.savings || 0);
                const loan = Number(totals.loanDeduction || 0);
                return `<tr><td>${escapeHtml(farmer.code)}</td><td>${escapeHtml(farmer.name)}</td><td class="num">${Number(totals.liters || 0).toFixed(1)}</td><td class="num">${money(totals.gross)}</td><td class="num">${money(loan)}</td><td class="num">${money(savings)}</td><td class="num">${money(Number(totals.gross || 0) - loan - savings)}</td><td></td></tr>`;
            });
            const summary = `<section class="roll-sheet"><h2 class="roll-summary-title">एकूण बिल सारांश · ${escapeHtml(periodText)} · ${escapeHtml(month)}</h2>
                <table><thead><tr><th>कोड</th><th>उत्पादक</th><th class="num">दूध L</th><th class="num">एकूण ₹</th><th class="num">कर्ज ₹</th><th class="num">बचत ₹</th><th class="num">निव्वळ ₹</th><th>सही</th></tr></thead><tbody>${summaryRows.join('')}</tbody></table></section>`;
            const html = `<!doctype html><html lang="mr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>१०-दिवसांचे दूध बिल</title><style>@page{size:A4 portrait;margin:5mm}html,body{margin:0;padding:0;width:auto}${styles}.roll-print-root thead{display:table-header-group}.roll-print-root tr{break-inside:avoid;page-break-inside:avoid}</style></head><body class="roll-print-root">${bills}${summary}</body></html>`;
            return { html, width: 595, height: 842 };
        }

        let billingDocumentBusy = false;
        async function prepareAndPrintBillingData(mode = 'pdf') {
            if (billingDocumentBusy) return;
            billingDocumentBusy = true;
            const buttons = document.querySelectorAll('[data-billing-document-action]');
            buttons.forEach((button) => { button.disabled = true; });
            try {
                const documentForPrint = buildRollBillingDocument();
                if (!documentForPrint) return showToast('निवडलेल्या १०-दिवसांच्या कालावधीत दूध संकलन नाही.', 'warning');
                const month = document.getElementById('billing-month')?.value || '';
                const period = document.getElementById('billing-period-select')?.value || '1';
                if (mode === 'print') await sendGayatriPrintDocument(documentForPrint.html, 'roll', documentForPrint);
                else await exportGayatriPdfDocument(documentForPrint.html, `Gayatri-10-Day-Bills-${month}-Period-${period}.pdf`, documentForPrint);
            } catch (error) {
                console.error('Bill document action failed', error);
                showToast(mode === 'print' ? 'प्रिंट करता आली नाही. पुन्हा प्रयत्न करा.' : 'PDF तयार करता आला नाही. पुन्हा प्रयत्न करा.', 'danger');
            } finally {
                billingDocumentBusy = false;
                buttons.forEach((button) => { button.disabled = false; });
            }
        }

        function saveNewLoan(event) {
            if (!window.gayatriIsAdmin) return showToast('कर्ज व्यवहारासाठी प्रशासक प्रवेश आवश्यक आहे.', 'danger');
            event.preventDefault();
            const farmerCode = parseInt(document.getElementById('loan-farmer-select').value);
            const amount = parseFloat(document.getElementById('loan-amount-input').value) || 0;
            const note = document.getElementById('loan-note-input').value || 'नवीन कर्ज / अ‍ॅडव्हान्स';

            const farmer = farmers.find(f => f.code === farmerCode);
            if (!farmer || amount <= 0) return showToast("कृपया उत्पादक निवडा आणि वैध रक्कम प्रविष्ट करा", "danger");

            farmer.loanBalance = (farmer.loanBalance || 0) + amount;
            localStorage.setItem(STORAGE_KEY_FARMERS, JSON.stringify(farmers));

            loans.push({
                id: Date.now(),
                farmerCode,
                date: new Date().toLocaleDateString('en-GB'),
                type: 'वाटप',
                amount,
                note
            });
            localStorage.setItem(STORAGE_KEY_LOANS, JSON.stringify(loans));

            showToast("कर्ज / अ‍ॅडव्हान्स यशस्वीरित्या वाटप करण्यात आले!", "success");
            document.getElementById('loan-amount-input').value = '';
            document.getElementById('loan-note-input').value = '';
            renderFarmersTable();
            renderIndividualLoanDetails();
            renderIndividualLoanStatement();
        }

        function loanFarmerFromSelect(selectId) {
            const code = Number(document.getElementById(selectId)?.value);
            return farmers.find((farmer) => Number(farmer.code) === code);
        }

        function showLoanDepositBalance() {
            const farmer = loanFarmerFromSelect('loan-deposit-farmer-select');
            const target = document.getElementById('loan-deposit-current-balance');
            if (target) target.textContent = `सध्याची कर्ज बाकी: ${money(farmer?.loanBalance || 0)}`;
        }

        function showLoanRecoveryBalance() {
            const farmer = loanFarmerFromSelect('loan-recovery-farmer-select');
            const target = document.getElementById('loan-recovery-current-balance');
            const input = document.getElementById('loan-recovery-per-collection');
            if (target) target.textContent = `सध्याची कर्ज बाकी: ${money(farmer?.loanBalance || 0)}`;
            if (input && farmer) input.value = Number(farmer.loanRecoveryPerCollection || 0).toFixed(2);
        }

        function saveLoanDeposit(event) {
            if (!window.gayatriIsAdmin) return showToast('कर्ज व्यवहारासाठी प्रशासक प्रवेश आवश्यक आहे.', 'danger');
            event.preventDefault();
            const farmer = loanFarmerFromSelect('loan-deposit-farmer-select');
            const dateInput = document.getElementById('loan-deposit-date').value;
            const amount = Number(document.getElementById('loan-deposit-amount').value);
            const balance = Number(farmer?.loanBalance || 0);
            if (!farmer || !dateInput || !Number.isFinite(amount) || amount <= 0) return showToast('उत्पादक, तारीख आणि वैध जमा रक्कम निवडा.', 'danger');
            const depositDateIso = toIsoDate(dateInput);
            const futureLedger = loans.filter((loan) => Number(loan.farmerCode) === Number(farmer.code) && toIsoDate(loan.date) > depositDateIso);
            const futureIssued = futureLedger.filter((loan) => loan.type === 'वाटप' || loan.type === 'वर्षारंभ शिल्लक')
                .reduce((total, loan) => total + Number(loan.amount || 0), 0);
            const futureRecovered = futureLedger.filter((loan) => loan.type !== 'वाटप' && loan.type !== 'वर्षारंभ शिल्लक')
                .reduce((total, loan) => total + Number(loan.amount || 0), 0);
            const balanceOnDepositDate = Math.max(0, balance - futureIssued + futureRecovered);
            if (amount > balanceOnDepositDate) return showToast(`जमा रक्कम त्या तारखेच्या कर्ज बाकीपेक्षा जास्त असू शकत नाही (${money(balanceOnDepositDate)}).`, 'danger');
            const [year, month, day] = dateInput.split('-');
            const date = `${day}/${month}/${year}`;
            const roundedAmount = Math.round(amount * 100) / 100;
            farmer.loanBalance = Math.max(0, balance - roundedAmount);
            loans.push({ id: Date.now(), farmerCode: farmer.code, date, type: 'जमा', amount: roundedAmount, note: 'कर्ज जमा / परतफेड' });
            localStorage.setItem(STORAGE_KEY_FARMERS, JSON.stringify(farmers));
            localStorage.setItem(STORAGE_KEY_LOANS, JSON.stringify(loans));
            document.getElementById('loan-deposit-amount').value = '';
            renderFarmersTable();
            renderIndividualLoanDetails();
            renderIndividualLoanStatement();
            showToast('कर्ज जमा नोंद जतन झाली.', 'success');
        }

        function saveLoanRecoverySetting(event) {
            if (!window.gayatriIsAdmin) return showToast('कर्ज व्यवहारासाठी प्रशासक प्रवेश आवश्यक आहे.', 'danger');
            event.preventDefault();
            const farmer = loanFarmerFromSelect('loan-recovery-farmer-select');
            const amount = Number(document.getElementById('loan-recovery-per-collection').value);
            if (!farmer || !Number.isFinite(amount) || amount < 0) return showToast('कर्ज घेतलेला उत्पादक आणि वैध कपात रक्कम निवडा.', 'danger');
            if (amount > 0 && Number(farmer.loanBalance || 0) <= 0) return showToast('या उत्पादकाची कर्ज बाकी शिल्लक नाही.', 'danger');
            farmer.loanRecoveryPerCollection = Math.round(amount * 100) / 100;
            localStorage.setItem(STORAGE_KEY_FARMERS, JSON.stringify(farmers));
            renderFarmersTable();
            if (farmer.loanRecoveryPerCollection === 0) showToast('स्वयंचलित कर्ज कपात बंद केली.', 'success');
            else showToast(`प्रत्येक संकलनातून ${money(farmer.loanRecoveryPerCollection)} कपात सुरू होईल.`, 'success');
        }

        function renderIndividualLoanDetails() {
            const selectElem = document.getElementById('indiv-loan-farmer-select');
            if (!selectElem) return;
            const farmerCode = parseInt(selectElem.value);
            const tbody = document.getElementById('indiv-loan-history-tbody');
            if (!tbody) return;

            const farmer = farmers.find(f => f.code === farmerCode);
            if (!farmer) {
                document.getElementById('indiv-total-loan').innerText = '₹ 0';
                document.getElementById('indiv-total-recovered').innerText = '₹ 0';
                document.getElementById('indiv-remaining-balance').innerText = '₹ 0';
                tbody.innerHTML = '<tr><td colspan="4" class="p-4 text-center text-gray-400">माहिती उपलब्ध नाही</td></tr>';
                return;
            }

            const farmerLoans = loans.filter(l => l.farmerCode === farmerCode);
            let totalGiven = 0, totalRecovered = 0;

            farmerLoans.forEach(l => {
                if (l.type === 'वाटप' || l.type === 'वर्षारंभ शिल्लक') totalGiven += l.amount;
                else totalRecovered += l.amount;
            });

            document.getElementById('indiv-total-loan').innerText = '₹ ' + totalGiven.toFixed(2);
            document.getElementById('indiv-total-recovered').innerText = '₹ ' + totalRecovered.toFixed(2);
            document.getElementById('indiv-remaining-balance').innerText = '₹ ' + (farmer.loanBalance || 0).toFixed(2);

            tbody.innerHTML = '';
            farmerLoans.slice().reverse().forEach(l => {
                tbody.insertAdjacentHTML('beforeend', `
                    <tr class="hover:bg-gray-50">
                        <td class="p-2 text-xs text-gray-600">${l.date}</td>
                        <td class="p-2"><span class="px-2 py-0.5 text-xs rounded font-bold ${l.type === 'वाटप' ? 'bg-blue-100 text-blue-800' : 'bg-green-100 text-green-800'}">${l.type}</span></td>
                        <td class="p-2 text-xs font-bold ${l.type === 'वाटप' ? 'text-blue-900' : 'text-green-700'}">₹ ${l.amount.toFixed(2)}</td>
                        <td class="p-2 text-xs text-gray-500">${l.note || '-'}</td>
                    </tr>
                `);
            });
        }

        function renderIndividualLoanStatement() {
            const selectElem = document.getElementById('statement-loan-farmer-select');
            if (!selectElem) return;

            const farmerCode = parseInt(selectElem.value) || (farmers[0] ? farmers[0].code : null);
            if (farmerCode && selectElem.value != farmerCode) {
                selectElem.value = farmerCode;
            }

            const tbody = document.getElementById('stmt-loan-ledger-tbody');
            if (!tbody) return;

            const farmer = farmers.find(f => f.code === farmerCode);
            if (!farmer) {
                document.getElementById('stmt-total-given').innerText = '₹ 0.00';
                document.getElementById('stmt-total-recovered').innerText = '₹ 0.00';
                document.getElementById('stmt-remaining-balance').innerText = '₹ 0.00';
                document.getElementById('stmt-total-transactions').innerText = '0';
                document.getElementById('stmt-farmer-badge').innerText = '--';
                tbody.innerHTML = '<tr><td colspan="6" class="p-4 text-center text-gray-400">माहिती उपलब्ध करण्यासाठी उत्पादक निवडा</td></tr>';
                return;
            }

            document.getElementById('stmt-farmer-badge').innerText = `#${farmer.code} - ${farmer.name}`;

            const farmerLoans = loans.filter(l => l.farmerCode === farmerCode);
            
            // Sort chronologically (oldest to newest) to calculate running balance accurately
            const sortedLoans = farmerLoans.slice().sort((a, b) => toIsoDate(a.date).localeCompare(toIsoDate(b.date)) || String(a.id).localeCompare(String(b.id)));

            let totalGiven = 0;
            let totalRecovered = 0;
            let runningBal = 0;

            const ledgerRows = sortedLoans.map(l => {
                let creditVal = 0;
                let debitVal = 0;

                if (l.type === 'वाटप' || l.type === 'वर्षारंभ शिल्लक') {
                    creditVal = l.amount;
                    totalGiven += l.amount;
                    runningBal += l.amount;
                } else {
                    debitVal = l.amount;
                    totalRecovered += l.amount;
                    runningBal = Math.max(0, runningBal - l.amount);
                }

                return {
                    id: l.id,
                    date: l.date,
                    type: l.type,
                    credit: creditVal,
                    debit: debitVal,
                    runningBal: runningBal,
                    note: l.note || '-'
                };
            });

            document.getElementById('stmt-total-given').innerText = '₹ ' + totalGiven.toFixed(2);
            document.getElementById('stmt-total-recovered').innerText = '₹ ' + totalRecovered.toFixed(2);
            document.getElementById('stmt-remaining-balance').innerText = '₹ ' + Number(farmer.loanBalance ?? runningBal).toFixed(2);
            document.getElementById('stmt-total-transactions').innerText = ledgerRows.length;

            tbody.innerHTML = '';
            if (ledgerRows.length === 0) {
                tbody.innerHTML = '<tr><td colspan="6" class="p-4 text-center text-gray-400">कोणतीही कर्ज किंवा कपात नोंद उपलब्ध नाही</td></tr>';
                return;
            }

            // Display in reverse chronological order for recent-first reading
            ledgerRows.slice().reverse().forEach(row => {
                const isIssue = row.type === 'वाटप' || row.type === 'वर्षारंभ शिल्लक';
                const rowLabel = row.type === 'वर्षारंभ शिल्लक' ? 'मागील वर्षाची शिल्लक (+)' : isIssue ? 'कर्ज वाटप (+)' : 'कर्ज कपात (-)';
                tbody.insertAdjacentHTML('beforeend', `
                    <tr class="hover:bg-gray-50 border-b">
                        <td class="p-3 text-xs font-semibold text-gray-700">${row.date}</td>
                        <td class="p-3"><span class="px-2.5 py-1 text-xs rounded font-bold ${isIssue ? 'bg-blue-100 text-blue-800' : 'bg-emerald-100 text-emerald-800'}">${rowLabel}</span></td>
                        <td class="p-3 text-right font-bold text-blue-900">${row.credit > 0 ? '₹ ' + row.credit.toFixed(2) : '-'}</td>
                        <td class="p-3 text-right font-bold text-emerald-800">${row.debit > 0 ? '₹ ' + row.debit.toFixed(2) : '-'}</td>
                        <td class="p-3 text-right font-black text-rose-700">₹ ${row.runningBal.toFixed(2)}</td>
                        <td class="p-3 text-xs text-gray-600">${row.note}</td>
                    </tr>
                `);
            });
        }

        function printIndividualLoanA4Statement() {
            const selectElem = document.getElementById('statement-loan-farmer-select');
            if (!selectElem) return;

            const farmerCode = parseInt(selectElem.value);
            const farmer = farmers.find(f => f.code === farmerCode);
            if (!farmer) return showToast("कृपया वैध उत्पादक निवडा!", "danger");

            const container = document.getElementById('a4-print-container');
            if (!container) return;

            const farmerLoans = loans.filter(l => l.farmerCode === farmerCode)
                .sort((a, b) => toIsoDate(a.date).localeCompare(toIsoDate(b.date)) || String(a.id).localeCompare(String(b.id)));
            let totalGiven = 0, totalRecovered = 0, runningBal = 0;

            const ledger = farmerLoans.map(l => {
                let credit = 0, debit = 0;
                if (l.type === 'वाटप' || l.type === 'वर्षारंभ शिल्लक') {
                    credit = l.amount;
                    totalGiven += l.amount;
                    runningBal += l.amount;
                } else {
                    debit = l.amount;
                    totalRecovered += l.amount;
                    runningBal = Math.max(0, runningBal - l.amount);
                }
                return { date: l.date, type: l.type, credit, debit, runningBal, note: l.note || '-' };
            });

            const currentRem = farmer.loanBalance !== undefined ? farmer.loanBalance : runningBal;

            let html = `
                <div style="font-family: Inter, sans-serif; color: #0f172a; padding: 8mm 4mm; width: 100%;">
                    <!-- Header Section -->
                    <div style="border-bottom: 2.5px solid #1a5f7a; padding-bottom: 8px; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: flex-end;">
                        <div>
                            <div style="font-size: 20px; font-weight: 800; color: #1a5f7a; text-transform: uppercase;">गायत्री दूध संकलन</div>
                            <div style="font-size: 12px; font-weight: 700; color: #334155;">वैयक्तिक कर्ज व कपात खातेवही विवरण (Individual Loan Ledger & Statement Report)</div>
                        </div>
                        <div style="text-align: right; font-size: 10px; color: #475569;">
                            <strong>अहवाल तारीख:</strong> ${new Date().toLocaleDateString('en-GB')}<br>
                            <strong>वेळ:</strong> ${new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })}
                        </div>
                    </div>

                    <!-- Farmer Info Card -->
                    <div style="display: grid; grid-template-columns: repeat(4, 1fr); background: #f8fafc; border: 1.5px solid #cbd5e1; border-radius: 6px; padding: 8px 12px; font-size: 11px; margin-bottom: 14px; gap: 8px;">
                        <div><span style="color: #64748b; font-size: 10px;">उत्पादक कोड (Code):</span> <br><strong style="font-size: 12px; color: #0f172a;">#${farmer.code}</strong></div>
                        <div><span style="color: #64748b; font-size: 10px;">उत्पादक नाव (Name):</span> <br><strong style="font-size: 12px; color: #0f172a;">${farmer.name}</strong></div>
                        <div><span style="color: #64748b; font-size: 10px;">मोबाईल नंबर (Phone):</span> <br><strong style="font-size: 11px; color: #0f172a;">${farmer.phone || '-'}</strong></div>
                        <div><span style="color: #64748b; font-size: 10px;">प्राथमिक दूध प्रकार:</span> <br><strong style="font-size: 11px; color: #0f172a;">${farmer.milkType || 'म्हैस'}</strong></div>
                    </div>

                    <!-- Summary Highlight Cards -->
                    <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 16px;">
                        <div style="background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; padding: 8px; text-align: center;">
                            <span style="font-size: 10px; color: #1e40af; font-weight: 700; text-transform: uppercase;">एकूण दिलेले कर्ज (Total Credit)</span>
                            <div style="font-size: 16px; font-weight: 800; color: #1e3a8a; margin-top: 2px;">₹ ${totalGiven.toFixed(2)}</div>
                        </div>
                        <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 6px; padding: 8px; text-align: center;">
                            <span style="font-size: 10px; color: #166534; font-weight: 700; text-transform: uppercase;">कपातीद्वारे वसूल (Total Debit)</span>
                            <div style="font-size: 16px; font-weight: 800; color: #14532d; margin-top: 2px;">₹ ${totalRecovered.toFixed(2)}</div>
                        </div>
                        <div style="background: #fff1f2; border: 1px solid #fecdd3; border-radius: 6px; padding: 8px; text-align: center;">
                            <span style="font-size: 10px; color: #9f1239; font-weight: 700; text-transform: uppercase;">उर्वरित कर्ज शिल्लक (Balance)</span>
                            <div style="font-size: 16px; font-weight: 900; color: #881337; margin-top: 2px;">₹ ${currentRem.toFixed(2)}</div>
                        </div>
                    </div>

                    <!-- Detailed Table -->
                    <table style="width: 100%; border-collapse: collapse; font-size: 10.5px; margin-top: 6px;">
                        <thead>
                            <tr style="background: #1a5f7a; color: #ffffff; font-weight: 700; font-size: 10px; text-transform: uppercase;">
                                <th style="border: 1px solid #0f172a; padding: 6px;">तारीख (Date)</th>
                                <th style="border: 1px solid #0f172a; padding: 6px; text-align: left;">व्यवहार प्रकार (Type)</th>
                                <th style="border: 1px solid #0f172a; padding: 6px; text-align: right;">कर्ज दिले (+ Credit)</th>
                                <th style="border: 1px solid #0f172a; padding: 6px; text-align: right;">वसूल / कपात (- Debit)</th>
                                <th style="border: 1px solid #0f172a; padding: 6px; text-align: right;">बाकी कर्ज शिल्लक (Balance)</th>
                                <th style="border: 1px solid #0f172a; padding: 6px; text-align: left;">टीप / विवरण (Details)</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${ledger.length > 0 ? ledger.map(item => `
                                <tr style="border-bottom: 1px solid #cbd5e1;">
                                    <td style="border: 1px solid #cbd5e1; padding: 5px; text-align: center; font-weight: 600;">${item.date}</td>
                                    <td style="border: 1px solid #cbd5e1; padding: 5px; font-weight: 700; color: ${item.credit > 0 ? '#1e40af' : '#166534'};">${item.type === 'वर्षारंभ शिल्लक' ? 'मागील वर्षाची शिल्लक (+)' : item.credit > 0 ? 'कर्ज वाटप (+)' : 'दूध बिल कपात (-)'}</td>
                                    <td style="border: 1px solid #cbd5e1; padding: 5px; text-align: right; font-weight: 700; color: #1e3a8a;">${item.credit > 0 ? '₹' + item.credit.toFixed(2) : '-'}</td>
                                    <td style="border: 1px solid #cbd5e1; padding: 5px; text-align: right; font-weight: 700; color: #15803d;">${item.debit > 0 ? '₹' + item.debit.toFixed(2) : '-'}</td>
                                    <td style="border: 1px solid #cbd5e1; padding: 5px; text-align: right; font-weight: 800; color: #9f1239;">₹${item.runningBal.toFixed(2)}</td>
                                    <td style="border: 1px solid #cbd5e1; padding: 5px; color: #475569; font-size: 10px;">${item.note}</td>
                                </tr>
                            `).join('') : '<tr><td colspan="6" style="border: 1px solid #cbd5e1; padding: 12px; text-align: center; color: #64748b;">कोणताही कर्ज किंवा कपात व्यवहार आढळला नाही</td></tr>'}
                            <tr style="background: #f8fafc; font-weight: 800; font-size: 11px; border-top: 2px solid #0f172a;">
                                <td colspan="2" style="border: 1px solid #94a3b8; padding: 6px; text-align: right; text-transform: uppercase;">एकूण व्यवहार सारांश (Total Summary):</td>
                                <td style="border: 1px solid #94a3b8; padding: 6px; text-align: right; color: #1e3a8a;">₹${totalGiven.toFixed(2)}</td>
                                <td style="border: 1px solid #94a3b8; padding: 6px; text-align: right; color: #15803d;">₹${totalRecovered.toFixed(2)}</td>
                                <td style="border: 1px solid #94a3b8; padding: 6px; text-align: right; color: #881337; font-size: 12px;">₹${currentRem.toFixed(2)}</td>
                                <td style="border: 1px solid #94a3b8; padding: 6px;"></td>
                            </tr>
                        </tbody>
                    </table>

                    <!-- Signatures Footer -->
                    <div style="display: flex; justify-content: space-between; margin-top: 50px; font-size: 11px; font-weight: 700; color: #1e293b;">
                        <span>उत्पादकाची स्वाक्षरी (Farmer Sign)</span>
                        <span>तपासणाऱ्याची सही</span>
                        <span>गायत्री दूध संकलन (अधिकृत सही)</span>
                    </div>
                </div>
            `;

            container.innerHTML = html;
            document.body.classList.remove('print-receipt');
            document.body.classList.add('print-a4');
            printCurrentDocument(300);
        }

        function renderOverallLoanSummary() {
            const tbody = document.getElementById('overall-loan-summary-tbody');
            if (!tbody) return;

            const loansByFarmer = aggregateLoansByFarmer();
            const rows = farmers.map(f => {
                const { given = 0, recovered = 0 } = loansByFarmer.get(String(f.code)) || {};

                return `
                    <tr class="hover:bg-gray-50">
                        <td class="p-3 font-bold">${f.code}</td>
                        <td class="p-3 font-semibold">${f.name}</td>
                        <td class="p-3 font-bold text-blue-900">₹${given.toFixed(2)}</td>
                        <td class="p-3 font-bold text-green-700">₹${recovered.toFixed(2)}</td>
                        <td class="p-3 font-black text-amber-900">₹${(f.loanBalance || 0).toFixed(2)}</td>
                    </tr>
                `;
            });
            tbody.innerHTML = rows.join('');
        }

        function saveSavingsRateSetting() {
            if (!window.gayatriIsAdmin) return showToast('या सेटिंगसाठी प्रशासक प्रवेश आवश्यक आहे.', 'danger');
            const rateVal = parseFloat(document.getElementById('savings-rate-per-liter-input').value) || 1.0;
            savingsRateConfig = rateVal;
            localStorage.setItem(STORAGE_KEY_SAVINGS_RATE, savingsRateConfig.toString());
            showToast(`बचत दर प्रति लिटर ₹${rateVal.toFixed(2)} सेव्ह करण्यात आला!`, "success");
        }

        function renderIndividualSavingsDetails() {
            const selectElem = document.getElementById('indiv-savings-farmer-select');
            if (!selectElem) return;
            const farmerCode = Number(selectElem.value);
            const tbody = document.getElementById('indiv-savings-history-tbody');
            const selectedFarmer = document.getElementById('indiv-savings-selected-farmer');
            if (!tbody) return;

            const farmer = selectElem.value ? farmers.find(f => Number(f.code) === farmerCode) : null;
            if (!farmer) {
                if (selectedFarmer) selectedFarmer.textContent = 'बचत पाहण्यासाठी उत्पादक निवडा.';
                document.getElementById('indiv-savings-total-bal').innerText = '₹ 0.00';
                document.getElementById('indiv-savings-entries-count').innerText = '0';
                tbody.innerHTML = '<tr><td colspan="4" class="p-4 text-center text-gray-400">माहिती उपलब्ध नाही</td></tr>';
                return;
            }

            if (selectedFarmer) selectedFarmer.textContent = `निवडलेला उत्पादक: ${farmer.code} - ${farmer.name || '-'}`;
            const farmerCollections = collections.filter(c => Number(c.farmerCode) === farmerCode);
            const savingsCollections = farmerCollections.filter(c => Number(c.savingsDed || 0) > 0);
            document.getElementById('indiv-savings-total-bal').innerText = '₹ ' + Number(farmer.savingsBalance || 0).toFixed(2);
            document.getElementById('indiv-savings-entries-count').innerText = farmerCollections.length;

            tbody.innerHTML = '';
            if (!savingsCollections.length) {
                tbody.innerHTML = '<tr><td colspan="4" class="p-4 text-center text-gray-500">या उत्पादकासाठी बचत कपातीच्या नोंदी नाहीत</td></tr>';
            }
            savingsCollections.slice().reverse().forEach(c => {
                tbody.insertAdjacentHTML('beforeend', `
                    <tr class="hover:bg-gray-50">
                        <td class="p-2.5 text-xs text-gray-600">${c.date}</td>
                        <td class="p-2.5 text-xs font-semibold">${c.shift}</td>
                        <td class="p-2.5 text-xs font-bold">${Number(c.liters || 0).toFixed(1)} L</td>
                        <td class="p-2.5 text-xs font-bold text-emerald-700">₹ ${Number(c.savingsDed || 0).toFixed(2)}</td>
                    </tr>
                `);
            });
        }

        function handleIndividualSavingsFarmerSelection() {
            const selectElem = document.getElementById('indiv-savings-farmer-select');
            const codeInput = document.getElementById('indiv-savings-farmer-code');
            if (codeInput) codeInput.value = selectElem?.value || '';
            renderIndividualSavingsDetails();
        }

        function selectIndividualSavingsFarmerByCode(event = null) {
            if (event?.key && event.key !== 'Enter') return false;
            const codeInput = document.getElementById('indiv-savings-farmer-code');
            const selectElem = document.getElementById('indiv-savings-farmer-select');
            const code = String(codeInput?.value || '').trim();
            if (!code) {
                showToast('कृपया उत्पादक कोड टाका.', 'warning');
                return false;
            }
            const farmer = farmers.find((item) => String(item.code) === code);
            if (!farmer) {
                showToast('या कोडचा उत्पादक सापडला नाही.', 'warning');
                return false;
            }
            if (selectElem && !Array.from(selectElem.options).some((option) => option.value === String(farmer.code))) {
                populateFarmerDropdowns();
            }
            if (selectElem) selectElem.value = String(farmer.code);
            if (codeInput) codeInput.value = String(farmer.code);
            renderIndividualSavingsDetails();
            return true;
        }

        function renderTotalSavingsSummary() {
            const tbody = document.getElementById('total-savings-summary-tbody');
            if (!tbody) return;

            let grandSavings = 0;
            const rows = farmers.map(f => {
                const totalSav = f.savingsBalance || 0;
                grandSavings += totalSav;

                return `
                    <tr class="hover:bg-gray-50">
                        <td class="p-3 font-bold">${f.code}</td>
                        <td class="p-3 font-semibold">${f.name}</td>
                        <td class="p-3 text-xs text-gray-600">${f.phone || '-'}</td>
                        <td class="p-3 font-black text-emerald-700">₹ ${totalSav.toFixed(2)}</td>
                    </tr>
                `;
            });
            tbody.innerHTML = rows.join('');

            document.getElementById('dairy-grand-savings-total').innerText = '₹ ' + grandSavings.toFixed(2);
        }

        function exportIndividualSavingsPdf() {
            const selectElem = document.getElementById('indiv-savings-farmer-select');
            const farmerCode = Number(selectElem?.value);
            const farmer = farmers.find((item) => Number(item.code) === farmerCode);
            if (!farmer) return showToast('PDF साठी उत्पादक निवडा.', 'warning');

            const records = collections
                .filter((item) => Number(item.farmerCode) === farmerCode && Number(item.savingsDed || 0) > 0)
                .slice()
                .sort((left, right) => String(left.date).localeCompare(String(right.date)) || String(left.time || '').localeCompare(String(right.time || '')));
            const savedThisYear = records.reduce((total, item) => total + Number(item.savingsDed || 0), 0);
            const year = window.gayatriCurrentFinancialYear;
            const profile = reportKeyValueTable([
                ['उत्पादक कोड', String(farmer.code)], ['उत्पादकाचे नाव', farmer.name || '-'],
                ['मोबाईल नंबर', farmer.phone || '-'], ['नोंदणीकृत दूध प्रकार', farmer.milkType || '-'],
            ]);
            const summary = reportKeyValueTable([
                ['सध्याची बचत शिल्लक (मागील शिल्लकसह)', money(farmer.savingsBalance)],
                ['निवडलेल्या वर्षातील एकूण बचत जमा', money(savedThisYear)],
                ['बचत जमा नोंदी', String(records.length)],
            ]);
            const detail = reportTable(
                ['तारीख', 'सत्र', 'दूध प्रकार', 'दूध (लिटर)', 'दर (₹/लिटर)', 'बचत जमा (₹)'],
                records.map((item) => [
                    item.date || '-', item.shift || '-', item.milkType || '-',
                    `${Number(item.liters || 0).toFixed(1)} L`, money(item.rate), money(item.savingsDed),
                ]),
            );
            const html = reportSection('उत्पादकाची माहिती', profile)
                + reportSection('बचत सारांश', summary)
                + reportSection('बचत कपातींचा तपशील', detail);
            const period = year ? `${year.start_date} ते ${year.end_date}` : '';
            printA4Report(`वैयक्तिक बचत विवरणपत्र — ${farmer.name || farmer.code}`, period, html);
        }

        function exportTotalSavingsPdf() {
            const collectionsByFarmer = aggregateCollectionsByFarmer();
            const farmerRows = farmers.map((farmer) => {
                const records = (collectionsByFarmer.get(String(farmer.code))?.records || [])
                    .filter((item) => Number(item.savingsDed || 0) > 0);
                const savedThisYear = records.reduce((total, item) => total + Number(item.savingsDed || 0), 0);
                return { farmer, records, savedThisYear };
            });
            const allRecords = farmerRows.flatMap(({ farmer, records }) => records.map((item) => ({ farmer, item })))
                .sort((left, right) => String(left.item.date).localeCompare(String(right.item.date))
                    || Number(left.farmer.code) - Number(right.farmer.code)
                    || String(left.item.time || '').localeCompare(String(right.item.time || '')));
            const currentBalance = farmers.reduce((total, farmer) => total + Number(farmer.savingsBalance || 0), 0);
            const savedThisYear = farmerRows.reduce((total, row) => total + row.savedThisYear, 0);
            const summary = reportKeyValueTable([
                ['उत्पादक संख्या', String(farmers.length)], ['या वर्षातील एकूण बचत जमा', money(savedThisYear)],
                ['सर्व उत्पादकांची सध्याची एकूण बचत शिल्लक', money(currentBalance)], ['एकूण बचत नोंदी', String(allRecords.length)],
            ]);
            const balances = reportTable(
                ['कोड', 'उत्पादक नाव', 'मोबाईल नंबर', 'या वर्षातील जमा (₹)', 'सध्याची शिल्लक (₹)', 'नोंदी'],
                farmerRows.map(({ farmer, records, savedThisYear: farmerSaved }) => [
                    String(farmer.code), farmer.name || '-', farmer.phone || '-', money(farmerSaved),
                    money(farmer.savingsBalance), String(records.length),
                ]),
            );
            const detail = reportTable(
                ['तारीख', 'कोड', 'उत्पादक', 'सत्र', 'दूध प्रकार', 'दूध (लिटर)', 'दर (₹/लिटर)', 'बचत जमा (₹)'],
                allRecords.map(({ farmer, item }) => [
                    item.date || '-', String(farmer.code), farmer.name || '-', item.shift || '-', item.milkType || '-',
                    `${Number(item.liters || 0).toFixed(1)} L`, money(item.rate), money(item.savingsDed),
                ]),
            );
            const html = reportSection('सर्व उत्पादकांची बचत — सारांश', summary)
                + reportSection('उत्पादकनिहाय बचत शिल्लक', balances)
                + reportSection('सर्व बचत जमा व्यवहार', detail);
            const year = window.gayatriCurrentFinancialYear;
            const period = year ? `${year.start_date} ते ${year.end_date}` : '';
            printA4Report('सर्व उत्पादकांची एकूण बचत', period, html);
        }

        function calculateBonusAll() {
            const ratePerLiter = Math.max(0, parseFloat(document.getElementById('bonus-rate-input')?.value) || 0);
            const tbody = document.getElementById('bonus-tbody');
            if (!tbody) return;

            const collectionsByFarmer = aggregateCollectionsByFarmer();
            bonusSummaryCache = farmers.map((farmer) => {
                const rows = uniqueRecords(collectionsByFarmer.get(String(farmer.code))?.records || []);
                const liters = rows.reduce((total, item) => total + Number(item.liters || 0), 0);
                const bill = rows.reduce((total, item) => total + Number(item.gross || 0), 0);
                return { code: farmer.code, name: farmer.name, liters, bill, rate: ratePerLiter, bonus: liters * ratePerLiter };
            });
            tbody.innerHTML = bonusSummaryCache.map((item) => `<tr class="hover:bg-gray-50">
                    <td class="p-3 font-bold">${escapeHtml(item.code)}</td>
                    <td class="p-3 font-semibold">${escapeHtml(item.name)}</td>
                    <td class="p-3 font-bold">${item.liters.toFixed(2)} L</td>
                    <td class="p-3 font-bold text-gray-800">${money(item.bill)}</td>
                    <td class="p-3 font-semibold">${money(item.rate)} / L</td>
                    <td class="p-3 font-extrabold text-amber-900">${money(item.bonus)}</td>
                    <td class="p-3"><div style="min-width:120px;border-bottom:1px solid #64748b;height:24px"></div></td>
                </tr>`).join('');
            const totalLiters = bonusSummaryCache.reduce((total, item) => total + item.liters, 0);
            const totalBill = bonusSummaryCache.reduce((total, item) => total + item.bill, 0);
            const totalBonus = bonusSummaryCache.reduce((total, item) => total + item.bonus, 0);
            const foot = document.getElementById('bonus-tfoot');
            if (foot) foot.innerHTML = `<tr><td class="p-3" colspan="2">एकूण</td><td class="p-3">${totalLiters.toFixed(2)} L</td><td class="p-3">${money(totalBill)}</td><td class="p-3">${money(ratePerLiter)} / L</td><td class="p-3">${money(totalBonus)}</td><td></td></tr>`;
        }

        const RATE_CHART_DEFAULT_RANGE = { minFat: '4.0', maxFat: '10.0' };
        const RATE_CHART_PAGE_SIZE = 100;

        function isFatSnfMatrixChart(config) {
            return config?.format === 'FAT_SNF_TABLE' && Array.isArray(config.rates);
        }

        function isFatSnfRateChart(config) {
            return config?.format === 'FAT_SNF_ROWS' && Array.isArray(config.rows);
        }

        function isAnyFatSnfChart(config) {
            return isFatSnfMatrixChart(config) || isFatSnfRateChart(config);
        }

        function rateChartCopy(chart) {
            if (!chart) return null;
            if (isFatSnfRateChart(chart)) return { ...chart, rows: chart.rows.map((row) => ({ ...row })) };
            if (isFatSnfMatrixChart(chart)) return { ...chart, rates: [...chart.rates] };
            return { ...chart };
        }

        function rateChartTicks(value, label) {
            if (value === null || value === undefined || String(value).trim() === '') {
                throw new Error(`${label} भरा.`);
            }
            const number = Number(value);
            if (!Number.isFinite(number) || number < 0 || number > 20) {
                throw new Error(`${label} 0.0 ते 20.0 दरम्यान असणे आवश्यक आहे.`);
            }
            const ticks = Math.round(number * 10);
            if (Math.abs(number * 10 - ticks) > 0.000001) {
                throw new Error(`${label} 0.1 च्या टप्प्याने भरा.`);
            }
            return ticks;
        }

        function readRateChartRange(prefix) {
            const minFat = rateChartTicks(document.getElementById(`${prefix}-min-fat`).value, 'सुरुवातीचा FAT');
            const maxFat = rateChartTicks(document.getElementById(`${prefix}-max-fat`).value, 'शेवटचा FAT');
            if (maxFat < minFat) throw new Error('शेवटची FAT मर्यादा सुरुवातीच्या FAT मर्यादेपेक्षा कमी असू शकत नाही.');
            const entryCount = maxFat - minFat + 1;
            return { minFat, maxFat, entryCount };
        }

        function makeRateChart(range, rowForFat = () => ({ snf: '', rate: '' })) {
            const rows = [];
            for (let fatTick = range.minFat; fatTick <= range.maxFat; fatTick++) {
                const values = rowForFat(fatTick / 10) || {};
                rows.push({
                    fat: (fatTick / 10).toFixed(1),
                    snf: values.snf === null || values.snf === undefined ? '' : String(values.snf),
                    rate: values.rate === null || values.rate === undefined ? '' : String(values.rate),
                });
            }
            return {
                format: 'FAT_SNF_ROWS',
                minFat: (range.minFat / 10).toFixed(1),
                maxFat: (range.maxFat / 10).toFixed(1),
                rows,
            };
        }

        function rateFromMatrixChart(chart, fatValue, snfValue) {
            const minFat = rateChartTicks(chart.minFat, 'सुरुवातीचा FAT');
            const minSnf = rateChartTicks(chart.minSnf, 'सुरुवातीचा SNF');
            const maxFat = rateChartTicks(chart.maxFat, 'शेवटचा FAT');
            const maxSnf = rateChartTicks(chart.maxSnf, 'शेवटचा SNF');
            const snfCount = maxSnf - minSnf + 1;
            const fatCount = maxFat - minFat + 1;
            if (snfCount <= 0 || fatCount <= 0 || chart.rates.length !== fatCount * snfCount) return 0;
            const fatNumber = Number(fatValue);
            const snfNumber = Number(snfValue);
            if (!Number.isFinite(fatNumber) || !Number.isFinite(snfNumber)) return 0;
            const fatTick = Math.max(minFat, Math.min(maxFat, Math.round(fatNumber * 10)));
            const snfTick = Math.max(minSnf, Math.min(maxSnf, Math.round(snfNumber * 10)));
            const index = (fatTick - minFat) * snfCount + (snfTick - minSnf);
            return Number(chart.rates[index] || 0);
        }

        function rateFromChart(chart, fatValue, snfValue) {
            if (isFatSnfMatrixChart(chart)) return rateFromMatrixChart(chart, fatValue, snfValue);
            if (!isFatSnfRateChart(chart)) return 0;
            const minFat = rateChartTicks(chart.minFat, 'सुरुवातीचा FAT');
            const maxFat = rateChartTicks(chart.maxFat, 'शेवटचा FAT');
            if (maxFat < minFat || chart.rows.length !== maxFat - minFat + 1) return 0;
            const fatNumber = Number(fatValue);
            const snfNumber = Number(snfValue);
            if (!Number.isFinite(fatNumber) || !Number.isFinite(snfNumber)) return 0;
            const rawFatTick = Math.round(fatNumber * 10);
            if (rawFatTick < minFat) return Number(chart.rows[0]?.rate || 0);
            if (rawFatTick > maxFat) return Number(chart.rows[chart.rows.length - 1]?.rate || 0);

            const targetFatTick = rawFatTick;
            const targetSnfTick = Math.round(snfNumber * 10);
            let bestRow = null;
            let bestDistance = Infinity;
            let bestFatDistance = Infinity;
            for (const row of chart.rows) {
                const rowSnf = Number(row.snf);
                const rowRate = Number(row.rate);
                if (!String(row.snf ?? '').trim() || !String(row.rate ?? '').trim()
                    || !Number.isFinite(rowSnf) || !Number.isFinite(rowRate)) continue;
                const rowFatTick = rateChartTicks(row.fat, 'FAT');
                const rowSnfTick = rateChartTicks(row.snf, 'SNF');
                const fatDistance = Math.abs(rowFatTick - targetFatTick);
                const distance = fatDistance + Math.abs(rowSnfTick - targetSnfTick);
                if (distance < bestDistance || (distance === bestDistance && fatDistance < bestFatDistance)) {
                    bestRow = row;
                    bestDistance = distance;
                    bestFatDistance = fatDistance;
                }
            }
            return Number(bestRow?.rate || 0);
        }

        function rateChartForEditor(chart) {
            if (isFatSnfRateChart(chart)) return rateChartCopy(chart);
            if (isFatSnfMatrixChart(chart)) {
                const minFat = rateChartTicks(chart.minFat, 'सुरुवातीचा FAT');
                const maxFat = rateChartTicks(chart.maxFat, 'शेवटचा FAT');
                const minSnf = rateChartTicks(chart.minSnf, 'सुरुवातीचा SNF');
                const maxSnf = rateChartTicks(chart.maxSnf, 'शेवटचा SNF');
                return makeRateChart({ minFat, maxFat }, (fat) => {
                    const fatTick = Math.round(fat * 10);
                    const snfTick = Math.max(minSnf, Math.min(maxSnf, fatTick));
                    return { snf: (snfTick / 10).toFixed(1), rate: rateFromMatrixChart(chart, fat, snfTick / 10).toFixed(2) };
                });
            }
            return null;
        }

        function chartFromLegacyFormula(formula, range = RATE_CHART_DEFAULT_RANGE) {
            const minFat = rateChartTicks(range.minFat, 'सुरुवातीचा FAT');
            const maxFat = rateChartTicks(range.maxFat, 'शेवटचा FAT');
            const baseSnf = Number(formula?.baseSnf || 0);
            const snf = Math.max(0, Math.min(20, Math.round(baseSnf * 10) / 10));
            return makeRateChart({ minFat, maxFat }, (fat) => ({
                snf: snf.toFixed(1),
                rate: calculateRateFromFormula(formula, fat, snf).toFixed(2),
            }));
        }

        function setRateChartInputs(prefix, chart) {
            for (const [field, key] of [['min-fat', 'minFat'], ['max-fat', 'maxFat']]) {
                const input = document.getElementById(`${prefix}-${field}`);
                if (input) input.value = chart?.[key] ?? RATE_CHART_DEFAULT_RANGE[key];
            }
        }

        function renderRateTable(prefix) {
            const panel = document.getElementById(`${prefix}-rate-table-panel`);
            const chart = rateChartDrafts[prefix];
            if (!panel || !chart) return;
            const minFat = rateChartTicks(chart.minFat, 'सुरुवातीचा FAT');
            const maxFat = rateChartTicks(chart.maxFat, 'शेवटचा FAT');
            const totalRows = chart.rows.length;
            const totalPages = Math.max(1, Math.ceil(totalRows / RATE_CHART_PAGE_SIZE));
            rateChartPages[prefix] = Math.max(0, Math.min(totalPages - 1, Number(rateChartPages[prefix]) || 0));
            const page = rateChartPages[prefix];
            const start = page * RATE_CHART_PAGE_SIZE;
            const end = Math.min(totalRows, start + RATE_CHART_PAGE_SIZE);
            const rows = [];
            for (let index = start; index < end; index++) {
                const row = chart.rows[index];
                const fat = Number(row.fat).toFixed(1);
                rows.push(`<tr class="border-t"><td class="whitespace-nowrap px-2 py-1.5 font-semibold">${fat}</td><td class="px-2 py-1"><input type="number" min="0" max="20" step="0.1" inputmode="decimal" aria-label="${fat} FAT साठी SNF" value="${escapeHtml(row.snf ?? '')}" data-oninput="updateRateTableValue('${prefix}', ${index}, 'snf', this.value)" class="w-24 rounded border border-gray-300 p-1.5 text-right text-sm font-semibold"></td><td class="px-2 py-1"><input type="number" min="0" step="0.01" inputmode="decimal" aria-label="${fat} FAT साठी दर" value="${escapeHtml(row.rate ?? '')}" data-oninput="updateRateTableValue('${prefix}', ${index}, 'rate', this.value)" class="w-28 rounded border border-gray-300 p-1.5 text-right text-sm font-semibold"></td></tr>`);
            }
            panel.classList.remove('hidden');
            panel.innerHTML = `<div class="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs"><span>${totalRows} FAT ओळी · ${start + 1}–${end}</span><span>${(minFat / 10).toFixed(1)}–${(maxFat / 10).toFixed(1)} FAT</span></div><div class="max-h-[360px] overflow-auto rounded border"><table class="w-full text-left text-xs"><thead class="sticky top-0 z-10 bg-gray-100 text-gray-700"><tr><th class="px-2 py-2">FAT</th><th class="px-2 py-2">SNF</th><th class="px-2 py-2 text-right">दर ₹/लिटर</th></tr></thead><tbody>${rows.join('')}</tbody></table></div><div class="mt-2 flex items-center justify-between gap-2"><button type="button" data-onclick="changeRateTablePage('${prefix}', -1)" ${page === 0 ? 'disabled' : ''} class="rounded border px-3 py-1.5 text-xs font-semibold disabled:opacity-40">मागील</button><span class="text-xs text-gray-600">पान ${page + 1} / ${totalPages}</span><button type="button" data-onclick="changeRateTablePage('${prefix}', 1)" ${page >= totalPages - 1 ? 'disabled' : ''} class="rounded border px-3 py-1.5 text-xs font-semibold disabled:opacity-40">पुढील</button></div>`;
        }

        function renderRateMatrix() {
            const date = document.getElementById('rate-effective-date')?.value || localDateIso(new Date());
            for (const key of ['cow', 'buff']) {
                if (!rateChartDrafts[key]) {
                    const saved = rateFormulaForDate(date, key === 'cow' ? 'गाय' : 'म्हैस');
                    rateChartDrafts[key] = isAnyFatSnfChart(saved)
                        ? rateChartForEditor(saved)
                        : chartFromLegacyFormula(saved);
                    setRateChartInputs(key, rateChartDrafts[key]);
                    rateChartPages[key] = 0;
                }
                renderRateTable(key);
            }
            document.getElementById('cow-quick-sale-rate').value = saleRatesConfig.cow;
            document.getElementById('buff-quick-sale-rate').value = saleRatesConfig.buff;
            const select = document.getElementById('rate-version-select');
            if (select) {
                const chosen = select.value;
                const previous = rateVersions.filter((version) => !version.legacy)
                    .slice().sort((a, b) => String(b.effectiveDate).localeCompare(String(a.effectiveDate)));
                select.innerHTML = '<option value="">दर इतिहासातून निवडा</option>' + previous.map((version) =>
                    `<option value="${escapeHtml(version.id)}">लागू: ${escapeHtml(version.effectiveDate)} · नोंद: ${escapeHtml(version.createdDate || '-')}</option>`).join('');
                if (previous.some((version) => String(version.id) === chosen)) select.value = chosen;
            }
        }

        function generateRateTable(milkKey) {
            if (!['cow', 'buff'].includes(milkKey)) return;
            let range;
            try {
                range = readRateChartRange(milkKey);
            } catch (error) {
                return showToast(error instanceof Error ? error.message : 'दर तक्त्याची मर्यादा तपासा.', 'danger');
            }
            rateChartDrafts[milkKey] = makeRateChart(range);
            rateChartPages[milkKey] = 0;
            setRateChartInputs(milkKey, rateChartDrafts[milkKey]);
            renderRateTable(milkKey);
            showToast(`${milkKey === 'cow' ? 'गाय' : 'म्हैस'} FAT तक्ता तयार केला. प्रत्येक ओळीत SNF आणि दर भरा.`, 'success');
        }

        function updateRateTableValue(milkKey, index, field, value) {
            const chart = rateChartDrafts[milkKey];
            if (!chart || !Number.isInteger(index) || index < 0 || index >= chart.rows.length || !['snf', 'rate'].includes(field)) return;
            chart.rows[index][field] = String(value ?? '').trim();
        }

        function changeRateTablePage(milkKey, step) {
            const chart = rateChartDrafts[milkKey];
            if (!chart) return;
            const pageCount = Math.ceil(chart.rows.length / RATE_CHART_PAGE_SIZE);
            rateChartPages[milkKey] = Math.max(0, Math.min(pageCount - 1, rateChartPages[milkKey] + Number(step || 0)));
            renderRateTable(milkKey);
        }

        function rateChartDraftMatchesInputs(milkKey) {
            const chart = rateChartDrafts[milkKey];
            if (!chart) return false;
            try {
                const range = readRateChartRange(milkKey);
                return Number(chart.minFat) === range.minFat / 10
                    && Number(chart.maxFat) === range.maxFat / 10
                    && chart.rows.length === range.entryCount;
            } catch {
                return false;
            }
        }

        function validateRateChartDraft(milkKey) {
            const chart = rateChartDrafts[milkKey];
            if (!rateChartDraftMatchesInputs(milkKey)) throw new Error(`${milkKey === 'cow' ? 'गाय' : 'म्हैस'} मर्यादा बदलली आहे. दर तक्ता पुन्हा तयार करा.`);
            const range = readRateChartRange(milkKey);
            const rows = chart.rows.map((row, index) => {
                let snf;
                try {
                    snf = rateChartTicks(row.snf, `ओळ ${index + 1} मधील SNF`);
                } catch {
                    throw new Error(`${milkKey === 'cow' ? 'गाय' : 'म्हैस'} तक्त्यातील ${index + 1} क्रमांकाचा SNF भरा.`);
                }
                const rate = Number(row.rate);
                if (!String(row.rate ?? '').trim() || !Number.isFinite(rate) || rate < 0 || rate > 999999.99) {
                    throw new Error(`${milkKey === 'cow' ? 'गाय' : 'म्हैस'} तक्त्यातील ${index + 1} क्रमांकाचा दर भरा.`);
                }
                return { fat: ((range.minFat + index) / 10).toFixed(1), snf: (snf / 10).toFixed(1), rate: rate.toFixed(2) };
            });
            return { ...rateChartCopy(chart), rows };
        }

        function saveRateMasterSettings() {
            let cow;
            let buff;
            try {
                cow = validateRateChartDraft('cow');
                buff = validateRateChartDraft('buff');
            } catch (error) {
                return showToast(error instanceof Error ? error.message : 'दोन्ही दर तक्ते तपासा.', 'danger');
            }
            const today = localDateIso(new Date());
            const createdDate = document.getElementById('rate-entry-date')?.value || today;
            const effectiveDate = document.getElementById('rate-effective-date')?.value || createdDate;
            if (!createdDate || !effectiveDate) return showToast('दर नोंद आणि लागू तारीख निवडा.', 'danger');

            const version = { id: `rate-${effectiveDate}`, createdDate, effectiveDate, format: 'FAT_SNF_ROWS', cow, buff, legacy: false };
            rateVersions = rateVersions.filter((item) => item.legacy || item.effectiveDate !== effectiveDate);
            rateVersions.push(version);
            rateVersions.sort((a, b) => String(a.effectiveDate).localeCompare(String(b.effectiveDate)));
            rateChartDrafts = { cow: rateChartCopy(cow), buff: rateChartCopy(buff) };
            recalculateCollectionsForRateChange(effectiveDate);
            localStorage.setItem(STORAGE_KEY_RATES, JSON.stringify({ ...ratesConfig, saleRates: saleRatesConfig, versions: rateVersions }));
            localStorage.setItem(STORAGE_KEY_COLLECTIONS, JSON.stringify(collections));
            renderRateMatrix();
            renderRecentCollections();
            renderDailySummary();
            renderComprehensiveReport();
            if (!window.gayatriCloud?.syncKeys) return showToast('दर या डिव्हाइसवर जतन झाले; सर्व्हरशी जोडणी बाकी आहे.', 'warning');
            void window.gayatriCloud.syncKeys([STORAGE_KEY_RATES, STORAGE_KEY_COLLECTIONS])
                .then(() => showToast('दर सर्व्हरवर जतन झाले. लागू तारखेपासूनची संकलन बिले पुन्हा मोजली.', 'success'))
                .catch(() => showToast('दर या डिव्हाइसवर जतन झाले; सर्व्हरवर जतन बाकी आहे. जोडणी आल्यावर पुन्हा प्रयत्न होईल.', 'warning'));
        }

        window.applyPhotoMilkRateCharts = async function() {
            loadAllDataFromStorage();
            const effectiveDate = '2026-12-20';
            const versionId = 'photo-rate-charts-2026-12-20';
            if (rateVersions.some((version) => String(version.id) === versionId)) return false;
            const cowMinFat = 20;
            const cowMaxFat = cowMinFat + COW_PHOTO_RATE_VALUES.length - 1;
            const buffMinFat = 40;
            const buffMaxFat = buffMinFat + BUFFALO_PHOTO_RATE_VALUES.length - 1;
            if (cowMaxFat !== 55) throw new Error('Cow photo chart must cover FAT 2.0 through 5.5.');
            if (buffMaxFat !== 120) throw new Error('Buffalo photo chart must cover FAT 4.0 through 12.0.');
            const existingSameDay = rateVersions.find((version) => !version.legacy && version.effectiveDate === effectiveDate);
            const cow = makeRateChart({ minFat: cowMinFat, maxFat: cowMaxFat }, (fat) => ({
                snf: '8.5',
                rate: COW_PHOTO_RATE_VALUES[Math.round(fat * 10) - cowMinFat].toFixed(2),
            }));
            const buff = existingSameDay?.source === 'buffalo-photo-chart'
                ? rateChartCopy(existingSameDay.buff)
                : makeRateChart({ minFat: buffMinFat, maxFat: buffMaxFat }, (fat) => ({
                    snf: '9.0',
                    rate: BUFFALO_PHOTO_RATE_VALUES[Math.round(fat * 10) - buffMinFat].toFixed(2),
                }));
            rateVersions = rateVersions.filter((version) => version.legacy || version.effectiveDate !== effectiveDate);
            rateVersions.push({
                id: versionId,
                createdDate: effectiveDate,
                effectiveDate,
                format: 'FAT_SNF_ROWS',
                cow,
                buff,
                legacy: false,
                source: 'photo-rate-charts',
            });
            rateVersions.sort((left, right) => String(left.effectiveDate).localeCompare(String(right.effectiveDate)));
            recalculateCollectionsForRateChange(effectiveDate);
            localStorage.setItem(STORAGE_KEY_RATES, JSON.stringify({ ...ratesConfig, saleRates: saleRatesConfig, versions: rateVersions }));
            localStorage.setItem(STORAGE_KEY_COLLECTIONS, JSON.stringify(collections));
            rateChartDrafts.cow = rateChartCopy(cow);
            rateChartDrafts.buff = rateChartCopy(buff);
            setRateChartInputs('cow', cow);
            setRateChartInputs('buff', buff);
            renderRateMatrix();
            renderRecentCollections();
            renderDailySummary();
            renderComprehensiveReport();
            await window.gayatriCloud?.syncKeys?.([STORAGE_KEY_RATES, STORAGE_KEY_COLLECTIONS]);
            return true;
        };

        function rateFormulaForDate(date, milkType) {
            const key = milkType === 'गाय' ? 'cow' : 'buff';
            const applicable = rateVersions.filter((version) => String(version.effectiveDate || '') <= String(date || ''))
                .sort((a, b) => String(b.effectiveDate).localeCompare(String(a.effectiveDate)))[0];
            return applicable?.[key] || ratesConfig[key];
        }

        function calculateRateFromFormula(formula, fatValue, snfValue) {
            const fat = Number(fatValue || 0);
            const snf = Number(snfValue || 0);
            if (isAnyFatSnfChart(formula)) return rateFromChart(formula, fat, snf);
            if (fat <= 0 || snf <= 0) return 0;
            const raw = Number(formula.baseRate || 0)
                + ((fat - Number(formula.baseFat || 0)) * 10 + (snf - Number(formula.baseSnf || 0)) * 10) * Number(formula.diffMult || 0);
            return Math.max(20, raw);
        }

        function recalculateCollectionsForRateChange(effectiveDate) {
            let changed = false;
            collections.forEach((item) => {
                const date = toIsoDate(item.date);
                if (!date || date < effectiveDate) return;
                const formula = rateFormulaForDate(date, item.milkType);
                const rate = calculateRateFromFormula(formula, item.fat, item.snf);
                const gross = Number(item.liters || 0) * rate;
                const net = gross - Number(item.savingsDed || 0) - Number(item.loanDed || 0);
                if (Number(item.rate) !== rate || Number(item.gross) !== gross || Number(item.net) !== net) changed = true;
                item.rate = rate;
                item.gross = gross;
                item.net = net;
            });
            return changed;
        }

        function loadRateVersion(versionId) {
            const version = rateVersions.find((item) => String(item.id) === String(versionId));
            if (!version || version.legacy) return;
            for (const key of ['cow', 'buff']) {
                const config = version[key];
                rateChartDrafts[key] = isAnyFatSnfChart(config)
                    ? rateChartForEditor(config)
                    : chartFromLegacyFormula(config);
                setRateChartInputs(key, rateChartDrafts[key]);
                rateChartPages[key] = 0;
                renderRateTable(key);
            }
            document.getElementById('rate-entry-date').value = version.createdDate || localDateIso(new Date());
            document.getElementById('rate-effective-date').value = version.effectiveDate;
        }

        function setDefaultRateDates() {
            const today = localDateIso(new Date());
            for (const id of ['rate-entry-date', 'rate-effective-date']) {
                const input = document.getElementById(id);
                if (input && !input.value) input.value = today;
            }
        }

        function saveQuickShiftSaleRates() {
            const cowRate = Number(document.getElementById('cow-quick-sale-rate').value);
            const buffRate = Number(document.getElementById('buff-quick-sale-rate').value);
            if (!Number.isFinite(cowRate) || cowRate <= 0 || !Number.isFinite(buffRate) || buffRate <= 0) {
                return showToast('गाय आणि म्हैस विक्रीसाठी शून्यापेक्षा मोठा दर भरा.', 'danger');
            }
            saleRatesConfig = { cow: cowRate, buff: buffRate };
            localStorage.setItem(STORAGE_KEY_RATES, JSON.stringify({ ...ratesConfig, saleRates: saleRatesConfig, versions: rateVersions }));
            selectRegisterSaleRate();
            selectWalkinSaleRate();
            if (!window.gayatriCloud?.syncKeys) return showToast('विक्री दर या डिव्हाइसवर जतन झाले; सर्व्हरशी जोडणी बाकी आहे.', 'warning');
            void window.gayatriCloud.syncKeys([STORAGE_KEY_RATES])
                .then(() => showToast('क्विक शिफ्ट दूध विक्रीचे दर सर्व्हरवर जतन झाले.', 'success'))
                .catch(() => showToast('विक्री दर या डिव्हाइसवर जतन झाले; सर्व्हरवर जतन बाकी आहे. जोडणी आल्यावर पुन्हा प्रयत्न होईल.', 'warning'));
        }

        function localDateIso(date) {
            return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
        }

        function toIsoDate(value) {
            if (!value) return '';
            const text = String(value).trim();
            if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
            const match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
            if (match) return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
            return '';
        }

        function escapeHtml(value) {
            return String(value ?? '').replace(/[&<>"']/g, (character) => ({
                '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
            }[character]));
        }

        function setDefaultReportDates() {
            const today = localDateIso(new Date());
            ['dairy-report-date', 'dairy-report-to', 'indiv-report-from', 'indiv-report-to'].forEach((id) => {
                const input = document.getElementById(id);
                if (input && !input.value) input.value = today;
            });
            const from = document.getElementById('dairy-report-from');
            if (from && !from.value) from.value = today;
            toggleDairyReportMode();
        }

        function toggleDairyReportMode() {
            const rangeMode = document.getElementById('dairy-report-mode')?.value === 'range';
            document.getElementById('dairy-report-daily-controls')?.classList.toggle('hidden', rangeMode);
            document.getElementById('dairy-report-range-controls')?.classList.toggle('hidden', !rangeMode);
            document.getElementById('dairy-report-range-controls')?.classList.toggle('flex', rangeMode);
        }

        function reportDateRange() {
            const rangeMode = document.getElementById('dairy-report-mode')?.value === 'range';
            const from = toIsoDate(rangeMode ? document.getElementById('dairy-report-from')?.value : document.getElementById('dairy-report-date')?.value);
            const to = rangeMode ? toIsoDate(document.getElementById('dairy-report-to')?.value) : from;
            if (!from || !to || from > to) throw new Error('अहवालासाठी योग्य तारीख निवडा.');
            return { from, to, label: from === to ? from : `${from} ते ${to}` };
        }

        function inReportRange(record, range) {
            const date = toIsoDate(record.date);
            return date && date >= range.from && date <= range.to;
        }

        function money(value) { return `₹ ${Number(value || 0).toFixed(2)}`; }

        function reportTable(headers, rows) {
            const head = headers.map((value) => `<th style="border:1px solid #cbd5e1;padding:6px;text-align:left;background:#eaf3f6">${escapeHtml(value)}</th>`).join('');
            const body = rows.length ? rows.map((row) => `<tr>${row.map((cell) => `<td style="border:1px solid #cbd5e1;padding:5px">${escapeHtml(cell)}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${headers.length}" style="border:1px solid #cbd5e1;padding:8px;text-align:center;color:#64748b">नोंदी उपलब्ध नाहीत</td></tr>`;
            return `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:10px"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
        }

        function reportSection(title, html) {
            return `<section style="margin:14px 0"><h3 style="font-size:13px;color:#1a5f7a;border-bottom:1px solid #cbd5e1;padding:0 0 5px;margin:0 0 7px">${escapeHtml(title)}</h3>${html}</section>`;
        }

        let comprehensiveReportCache = null;

        function aggregateMilkTotals(records, amountFor) {
            const totals = {
                cow: { liters: 0, amount: 0 },
                buffalo: { liters: 0, amount: 0 },
            };
            uniqueRecords(records).forEach((record) => {
                const bucket = isCowMilkType(record.milkType) ? totals.cow : totals.buffalo;
                const liters = Number(record.liters || 0);
                const amount = Number(amountFor(record) || 0);
                bucket.liters += liters;
                bucket.amount += amount;
            });
            for (const bucket of [totals.cow, totals.buffalo]) {
                bucket.rate = bucket.liters > 0 ? bucket.amount / bucket.liters : 0;
            }
            totals.totalLiters = totals.cow.liters + totals.buffalo.liters;
            totals.totalAmount = totals.cow.amount + totals.buffalo.amount;
            return totals;
        }

        function overallReportTable(report) {
            const headers = ['क्र.', 'एकत्रित व्यवहार / हिशेब', 'गाय लि.', 'गाय दर ₹', 'गाय रक्कम ₹', 'म्हैस लि.', 'म्हैस दर ₹', 'म्हैस रक्कम ₹', 'एकूण लि.', 'एकूण रक्कम ₹', 'रोख ₹', 'उधारी ₹'];
            const widths = ['4%', '17%', '6%', '7%', '8%', '6%', '7%', '8%', '7%', '9%', '10%', '11%'];
            const header = headers.map((title, index) => `<th style="width:${widths[index]};border:1px solid #64748b;padding:6px 4px;background:#fff;text-align:${index < 2 ? 'left' : 'center'};vertical-align:middle;white-space:normal">${escapeHtml(title)}</th>`).join('');
            const body = report.rows.map((row) => {
                const cells = row.map((value, index) => `<td style="border:1px solid #64748b;background:#fff;padding:6px 4px;text-align:${index < 2 ? 'left' : 'right'};vertical-align:middle;white-space:normal">${escapeHtml(value)}</td>`).join('');
                return `<tr>${cells}</tr>`;
            }).join('');
            return `<table style="width:100%;table-layout:fixed;border-collapse:collapse;font-family:Inter,sans-serif;font-size:12.5px;line-height:1.25;color:#111"><colgroup>${widths.map((width) => `<col style="width:${width}">`).join('')}</colgroup><thead><tr style="font-size:11.5px;font-weight:800">${header}</tr></thead><tbody>${body}</tbody></table>`;
        }

        function overallDairyReportMarkup(report) {
            const brandLogo = document.querySelector('.dairy-brand-logo')?.src || '';
            const year = window.gayatriCurrentFinancialYear?.label || '';
            return `<div class="overall-report-sheet" style="font-family:Inter,sans-serif;color:#111;width:100%;box-sizing:border-box;padding:2mm 0">
                <div style="border-bottom:2px solid #1a5f7a;padding-bottom:7px;margin-bottom:8px;text-align:center">
                    <img src="${brandLogo}" alt="Gayatri Dudh Sankalen" style="width:64px;height:64px;object-fit:contain;display:block;margin:0 auto 5px">
                    <div style="font-size:18px;font-weight:800;color:#1a5f7a">गायत्री दूध संकलन</div>
                    <div style="font-size:11px;color:#475569;margin:3px 0">विश्वसनीय व पारदर्शक दुग्ध संकलन व्यवस्थापन प्रणाली</div>
                    <div style="font-size:13px;font-weight:700;margin-top:3px">डेअरीचा संपूर्ण अहवाल</div>
                    <div style="font-size:11px;color:#475569">कालावधी: ${escapeHtml(report.range.label)}${year ? ` | आर्थिक वर्ष: ${escapeHtml(year)}` : ''}</div>
                </div>${overallReportTable(report)}</div>`;
        }

        function generateDairyReport() {
            try {
                const range = reportDateRange();
                const dayCollections = uniqueRecords(collections.filter((item) => inReportRange(item, range)));
                const daySales = uniqueRecords(sales.filter((item) => inReportRange(item, range)));
                const dayWholesale = uniqueRecords(wholeDairySales.filter((item) => item.isCarryForward !== true && inReportRange(item, range)));
                const dayExpenses = uniqueRecords(expenses.filter((item) => inReportRange(item, range)));
                const collection = aggregateMilkTotals(dayCollections, (item) => item.gross ?? Number(item.liters || 0) * Number(item.rate || 0));
                const retail = aggregateMilkTotals(daySales, (item) => item.total ?? Number(item.liters || 0) * Number(item.rate || 0));
                const wholesale = aggregateMilkTotals(dayWholesale, (item) => item.total ?? Number(item.liters || 0) * Number(item.rate || 0));
                const retailCash = daySales.filter((item) => item.payMode !== 'Credit').reduce((total, item) => total + Number(item.total || 0), 0);
                const retailCredit = daySales.filter((item) => item.payMode === 'Credit').reduce((total, item) => total + Number(item.total || 0), 0);
                const wholesaleCash = dayWholesale.filter((item) => item.payType !== 'Credit').reduce((total, item) => total + Number(item.total || 0), 0);
                const wholesaleCredit = dayWholesale.filter((item) => item.payType === 'Credit').reduce((total, item) => total + Number(item.total || 0), 0);
                const expenseTotal = dayExpenses.reduce((total, item) => total + Number(item.amount || 0), 0);
                const retailRevenue = retail.totalAmount;
                const wholesaleRevenue = wholesale.totalAmount;
                const procurementCost = collection.totalAmount;
                const collectionNetByType = { cow: 0, buffalo: 0 };
                dayCollections.forEach((item) => {
                    const key = isCowMilkType(item.milkType) ? 'cow' : 'buffalo';
                    collectionNetByType[key] += Number(item.net ?? (Number(item.gross || 0) - Number(item.savingsDed || 0) - Number(item.loanDed || 0)));
                });
                const collectionNetPayable = collectionNetByType.cow + collectionNetByType.buffalo;
                const profit = retailRevenue + wholesaleRevenue - procurementCost - expenseTotal;
                const cashSales = retailCash + wholesaleCash;
                const creditSales = retailCredit + wholesaleCredit;
                const fmt = (value) => Number(value || 0).toFixed(2);
                const milkCells = (summary) => [fmt(summary.cow.liters), fmt(summary.cow.rate), fmt(summary.cow.amount), fmt(summary.buffalo.liters), fmt(summary.buffalo.rate), fmt(summary.buffalo.amount), fmt(summary.totalLiters), fmt(summary.totalAmount)];
                const totalsOnlyCells = (total, cash, credit, cow = 0, buffalo = 0) => [
                    '0.00', '—', fmt(cow), '0.00', '—', fmt(buffalo), '0.00', fmt(total), fmt(cash), fmt(credit),
                ];
                const rows = [
                    ['1', 'दूध संकलन', ...milkCells(collection), '—', '—'],
                    ['2', 'दूध विक्री', ...milkCells(retail), fmt(retailCash), fmt(retailCredit)],
                    ['3', 'होल डेअरी / घाऊक दूध विक्री', ...milkCells(wholesale), fmt(wholesaleCash), fmt(wholesaleCredit)],
                    ['4', 'दैनिक खर्च', ...totalsOnlyCells(expenseTotal, expenseTotal, 0)],
                    ['5', 'संकलन निव्वळ देय', ...totalsOnlyCells(collectionNetPayable, 0, collectionNetPayable, collectionNetByType.cow, collectionNetByType.buffalo)],
                    ['6', 'एकूण विक्री उत्पन्न', ...milkCells({
                        cow: { liters: retail.cow.liters + wholesale.cow.liters, amount: retail.cow.amount + wholesale.cow.amount, rate: (retail.cow.amount + wholesale.cow.amount) / (retail.cow.liters + wholesale.cow.liters || 1) },
                        buffalo: { liters: retail.buffalo.liters + wholesale.buffalo.liters, amount: retail.buffalo.amount + wholesale.buffalo.amount, rate: (retail.buffalo.amount + wholesale.buffalo.amount) / (retail.buffalo.liters + wholesale.buffalo.liters || 1) },
                        totalLiters: retail.totalLiters + wholesale.totalLiters,
                        totalAmount: retailRevenue + wholesaleRevenue,
                    }), fmt(cashSales), fmt(creditSales)],
                    ['7', 'एकूण दूध संकलन खर्च', ...totalsOnlyCells(procurementCost, 0, procurementCost, collection.cow.amount, collection.buffalo.amount)],
                    ['8', 'एकूण दैनिक खर्च', ...totalsOnlyCells(expenseTotal, expenseTotal, 0)],
                    ['9', 'अंतिम नफा / तोटा', ...totalsOnlyCells(profit, cashSales - expenseTotal, creditSales - procurementCost)],
                ];
                const report = { range, rows, profit, collection, retail, wholesale, procurementCost, collectionNetPayable, retailRevenue, wholesaleRevenue, expenseTotal };
                comprehensiveReportCache = report;
                return comprehensiveReportCache;
            } catch (error) {
                showToast(error.message || 'अहवाल तयार करता आला नाही.', 'danger');
                return null;
            }
        }

        function renderComprehensiveReport() {
            comprehensiveReportCache = null;
        }

        function renderReportOverview() { renderComprehensiveReport(); }

        function printA4Report(title, period, content) {
            const container = document.getElementById('a4-print-container');
            if (!container) return;
            const year = window.gayatriCurrentFinancialYear?.label || '';
            const brandLogo = document.querySelector('.dairy-brand-logo')?.src || '';
            container.innerHTML = `<div style="font-family:Inter,sans-serif;color:#111;padding:8mm"><div style="border-bottom:2px solid #1a5f7a;padding-bottom:8px;margin-bottom:12px;text-align:center"><img src="${brandLogo}" alt="Gayatri Dudh Sankalen" style="width:64px;height:64px;object-fit:contain;display:block;margin:0 auto 5px"><div style="font-size:20px;font-weight:800;color:#1a5f7a">गायत्री दूध संकलन</div><div style="font-size:11px;color:#475569;margin:3px 0">विश्वसनीय व पारदर्शक दुग्ध संकलन व्यवस्थापन प्रणाली</div><div style="font-size:15px;font-weight:700;margin-top:7px">${escapeHtml(title)}</div><div style="font-size:11px;color:#475569">कालावधी: ${escapeHtml(period)}${year ? ` | आर्थिक वर्ष: ${escapeHtml(year)}` : ''}</div></div>${content}<div style="margin-top:18px;border-top:1px solid #cbd5e1;padding-top:6px;text-align:center;font-size:9px;color:#64748b">अहवाल तयार केल्याची वेळ: ${escapeHtml(new Date().toLocaleString('en-IN'))}</div></div>`;
            document.body.classList.remove('print-receipt');
            document.body.classList.add('print-a4');
            printCurrentDocument(300);
        }

        function reportKeyValueTable(rows) {
            return reportTable(['तपशील', 'माहिती'], rows);
        }

        function exportDairyReportPdf() {
            const report = generateDairyReport();
            const container = document.getElementById('a4-print-container');
            if (!report || !container) return;
            let pageStyle = document.getElementById('overall-report-print-page-style');
            if (!pageStyle) {
                pageStyle = document.createElement('style');
                pageStyle.id = 'overall-report-print-page-style';
                document.head.appendChild(pageStyle);
            }
            pageStyle.textContent = '@page { size: A4 landscape; margin: 6mm; }';
            container.classList.add('overall-dairy-report');
            container.innerHTML = overallDairyReportMarkup(report);
            document.body.classList.remove('print-receipt');
            document.body.classList.add('print-a4', 'print-landscape-report');
            printCurrentDocument(300, () => {
                container.classList.remove('overall-dairy-report');
                pageStyle.remove();
            });
        }

        async function signInDairyUser(event) {
            event.preventDefault();
            const button = document.getElementById('login-submit');
            const error = document.getElementById('login-error');
            const loginId = document.getElementById('login-id').value;
            const password = document.getElementById('login-password').value;
            error.classList.add('hidden');
            button.disabled = true;
            button.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i>प्रवेश तपासत आहे';
            try {
                await window.gayatriCloud.signIn(loginId, password);
                document.getElementById('login-password').value = '';
                switchTab('milk-collection');
            } catch (reason) {
                error.textContent = reason instanceof Error ? reason.message : 'प्रवेश करता आला नाही.';
                error.classList.remove('hidden');
            } finally {
                button.disabled = false;
                button.innerHTML = '<i class="fa-solid fa-right-to-bracket mr-2"></i>प्रवेश करा';
            }
        }

        async function signOutDairyUser() {
            if (!window.gayatriCloud) return;
            await window.gayatriCloud.signOut();
        }

        async function changeDairyPassword(event) {
            event.preventDefault();
            const currentPassword = document.getElementById('current-account-password').value;
            const nextPassword = document.getElementById('new-account-password').value;
            const confirmPassword = document.getElementById('confirm-account-password').value;
            if (nextPassword !== confirmPassword) {
                showToast('नवीन पासवर्ड जुळत नाहीत. (New passwords do not match.)', 'danger');
                return;
            }
            if (currentPassword === nextPassword) {
                showToast('नवीन पासवर्ड सध्याच्या पासवर्डपेक्षा वेगळा असावा.', 'danger');
                return;
            }
            try {
                await window.gayatriCloud.changePassword(currentPassword, nextPassword);
                document.getElementById('account-password-form').reset();
                showToast('लॉगिन पासवर्ड यशस्वीरित्या बदलला.', 'success');
            } catch (error) {
                showToast(error.message || 'पासवर्ड बदलता आला नाही.', 'danger');
            }
        }

        async function createDairyUser(event) {
            event.preventDefault();
            const input = {
                loginId: document.getElementById('new-user-id').value.trim(),
                displayName: document.getElementById('new-user-name').value.trim(),
                password: document.getElementById('new-user-password').value,
                mobile: document.getElementById('new-user-mobile').value.trim(),
            };
            try {
                const created = await window.gayatriCloud.createUser(input);
                document.getElementById('user-create-form').reset();
                showToast(`वापरकर्ता ${created.loginId} तयार झाला.`, 'success');
                userListLoadedAt = 0;
                renderDairyUserList();
            } catch (error) {
                showToast(error.message || 'वापरकर्ता तयार करता आला नाही.', 'danger');
            }
        }

        let userListLoadedAt = 0;
        let dairyUserCache = [];
        async function renderDairyUserList() {
            const container = document.getElementById('dairy-user-list');
            if (!container || !window.gayatriIsAdmin || !window.gayatriCloud?.membership) return;
            if (Date.now() - userListLoadedAt < 3000) return;
            userListLoadedAt = Date.now();
            try {
                const users = await window.gayatriCloud.listUsers();
                dairyUserCache = users;
                container.innerHTML = users.length ? users.map((user) => `<div class="flex flex-wrap items-center justify-between gap-2 p-2"><span class="font-bold">${escapeHtml(user.display_name)}</span><span class="text-xs text-gray-500">${escapeHtml(user.login_id)}</span><span class="rounded bg-teal-50 px-2 py-1 text-[10px] font-bold text-teal-800">वापरकर्ता</span><span class="flex gap-1"><button data-onclick="editDairyUser('${escapeHtml(user.user_id)}')" class="rounded border border-blue-200 px-2 py-1 text-xs font-bold text-blue-700"><i class="fa-solid fa-pen mr-1"></i>संपादन</button><button data-onclick="deleteDairyUser('${escapeHtml(user.user_id)}')" class="rounded border border-rose-200 px-2 py-1 text-xs font-bold text-rose-700"><i class="fa-solid fa-trash mr-1"></i>हटवा</button></span></div>`).join('') : '<p class="p-3 text-xs text-gray-500">वापरकर्ता तयार केलेले नाहीत.</p>';
            } catch (error) {
                container.innerHTML = `<p class="p-3 text-xs text-amber-700">यादी लोड झाली नाही: ${escapeHtml(error.message)}</p>`;
            }
        }

        function editDairyUser(userId) {
            const user = dairyUserCache.find((item) => item.user_id === userId);
            if (!user) return showToast('वापरकर्त्याची माहिती पुन्हा लोड करून प्रयत्न करा.', 'danger');
            document.getElementById('edit-user-id').value = user.user_id;
            document.getElementById('edit-user-login').value = user.login_id;
            document.getElementById('edit-user-name').value = user.display_name;
            document.getElementById('edit-user-password').value = '';
            document.getElementById('dairy-user-edit-modal').classList.remove('hidden');
        }

        function closeDairyUserEdit() {
            document.getElementById('dairy-user-edit-modal').classList.add('hidden');
            document.getElementById('dairy-user-edit-form').reset();
        }

        async function saveDairyUserEdit(event) {
            event.preventDefault();
            const input = {
                action: 'update',
                userId: document.getElementById('edit-user-id').value,
                loginId: document.getElementById('edit-user-login').value.trim(),
                displayName: document.getElementById('edit-user-name').value.trim(),
                password: document.getElementById('edit-user-password').value,
            };
            try {
                await window.gayatriCloud.manageUser(input);
                closeDairyUserEdit();
                showToast('वापरकर्ता खाते अपडेट झाले.', 'success');
                userListLoadedAt = 0;
                await renderDairyUserList();
            } catch (error) { showToast(error.message || 'वापरकर्ता अपडेट करता आला नाही.', 'danger'); }
        }

        async function deleteDairyUser(userId, confirmed = false) {
            const user = dairyUserCache.find((item) => item.user_id === userId);
            if (!user) return;
            if (!confirmed) return openRecordDeleteDialog(
                `वापरकर्ता ${user.login_id} चे लॉगिन बंद करून यादीतून हटवायचे का?`,
                () => { void deleteDairyUser(userId, true); }
            );
            try {
                await window.gayatriCloud.manageUser({ action: 'delete', userId });
                showToast(`वापरकर्ता ${user.login_id} हटवला.`, 'success');
                userListLoadedAt = 0;
                await renderDairyUserList();
            } catch (error) { showToast(error.message || 'वापरकर्ता हटवता आला नाही.', 'danger'); }
        }

        function populateFinancialYearSelect(years) {
            const select = document.getElementById('financial-year-select');
            const container = document.getElementById('financial-year-list');
            if (select) {
                select.innerHTML = years.map((year) => `<option value="${escapeHtml(year.id)}">${escapeHtml(year.label)}</option>`).join('');
                select.value = window.gayatriCloud?.financialYearId || years.find((year) => year.is_active)?.id || '';
            }
            if (container) {
                container.innerHTML = years.length ? years.map((year) => `<div class="flex items-center justify-between gap-3 p-2"><span><strong>${escapeHtml(year.label)}</strong><small class="ml-2 text-gray-500">${escapeHtml(year.start_date)} – ${escapeHtml(year.end_date)}</small></span>${year.is_active ? '<span class="rounded bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-800">सक्रिय</span>' : `<button data-onclick="switchFinancialYear('${escapeHtml(year.id)}')" class="rounded border px-2 py-1 text-xs font-bold text-[#1a5f7a]">निवडा</button>`}</div>`).join('') : '<p class="p-3 text-xs text-gray-500">आर्थिक वर्ष तयार केलेले नाही.</p>';
            }
        }

        async function switchFinancialYear(yearId) {
            if (!yearId || !window.gayatriCloud) return;
            try {
                const years = await window.gayatriCloud.switchYear(yearId);
                populateFinancialYearSelect(years);
                window.renderAllDairyData?.();
                showToast('निवडलेल्या आर्थिक वर्षाचा डेटा लोड झाला.', 'success');
            } catch (error) { showToast(error.message || 'आर्थिक वर्ष बदलता आले नाही.', 'danger'); }
        }

        function dairyDateIso(value) {
            const raw = String(value || '').trim();
            let match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
            if (match) return `${match[1]}-${String(match[2]).padStart(2, '0')}-${String(match[3]).padStart(2, '0')}`;
            match = raw.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/);
            if (!match) return null;
            return `${match[3]}-${String(match[2]).padStart(2, '0')}-${String(match[1]).padStart(2, '0')}`;
        }

        function recordIsInFinancialYear(record, start, end) {
            if (!start || !end) return true;
            const date = dairyDateIso(record?.date);
            return !date || (date >= start && date <= end);
        }

        async function saveFinancialYear(label, start, end, errorTarget = 'login-error') {
            if (!label.trim() || !start || !end || start > end) throw new Error('आर्थिक वर्षाचे नाव आणि योग्य तारखा भरा.');
            const previousYear = window.gayatriCurrentFinancialYear || null;
            const inNewYear = (record) => recordIsInFinancialYear(record, start, end);
            const carriedCreditSales = previousYear
                ? wholeDairySales.filter((sale) => sale.payType === 'Credit' && sale.isPaid !== true)
                : [];
            const yearRetailCreditSales = sales.filter((sale) => sale.saleCategory === 'रजिस्टर ग्राहक' && sale.payMode === 'Credit' && inNewYear(sale))
                .reduce((total, sale) => total + Number(sale.total || 0), 0);
            const yearRetailPayments = custTransactions.filter((transaction) => transaction.type === 'बिल जमा' && inNewYear(transaction))
                .reduce((total, transaction) => total + Number(transaction.amount || 0), 0);
            const yearWholeSales = wholeDairySales.filter(inNewYear);
            const yearWholeCreditSales = yearWholeSales.filter((sale) => sale.payType === 'Credit')
                .reduce((total, sale) => total + Number(sale.total || 0), 0);
            const yearWholeCreditPaid = yearWholeSales.filter((sale) => sale.payType === 'Credit' && sale.isPaid === true)
                .reduce((total, sale) => total + Number(sale.total || 0), 0);
            const openingRetailReceivables = saleCustomers.reduce((total, customer) => total + Number(customer.balanceBill || 0), 0)
                - (previousYear ? 0 : yearRetailCreditSales)
                + (previousYear ? 0 : yearRetailPayments);
            const openingWholeDairyReceivables = wholeDairyPartners.reduce((total, partner) => total + Number(partner.creditBalance || 0), 0)
                - (previousYear
                    ? carriedCreditSales.reduce((total, sale) => total + Number(sale.total || 0), 0)
                    : yearWholeCreditSales - yearWholeCreditPaid);
            const yearSavingsAdded = collections.filter(inNewYear)
                .reduce((total, collection) => total + Number(collection.savingsDed || 0), 0);
            const openingSavingsPayable = farmers.reduce((total, farmer) => total + Number(farmer.savingsBalance || 0), 0)
                - (previousYear ? 0 : yearSavingsAdded);
            const periodLoans = loans.filter(inNewYear);
            const periodLoanTotals = new Map();
            for (const loan of periodLoans) {
                const key = String(loan.farmerCode);
                const totals = periodLoanTotals.get(key) || { issued: 0, recovered: 0 };
                if (loan.type === 'वाटप' || loan.type === 'वर्षारंभ शिल्लक') totals.issued += Number(loan.amount || 0);
                else totals.recovered += Number(loan.amount || 0);
                periodLoanTotals.set(key, totals);
            }
            const openingLoanBalances = new Map(farmers.map((farmer) => {
                const { issued: yearIssued = 0, recovered: yearRecovered = 0 } = periodLoanTotals.get(String(farmer.code)) || {};
                return [String(farmer.code), Math.max(0, Number(farmer.loanBalance || 0) - (previousYear ? 0 : yearIssued) + (previousYear ? 0 : yearRecovered))];
            }));
            const result = await window.gayatriCloud.createYear(label.trim(), start, end);
            const year = Array.isArray(result) ? result[0] : result;
            await window.gayatriCloud.switchYear(year.id);
            const carryForwardRecords = carriedCreditSales.map((sale) => ({
                ...sale,
                id: `opening-credit-${year.id}-${sale.id}`,
                date: start.split('-').reverse().join('/'),
                originalSaleDate: sale.originalSaleDate || sale.date,
                isCarryForward: true,
                isPaid: false,
                paidAt: null,
            }));
            const existingSaleIds = new Set(wholeDairySales.map((sale) => String(sale.id)));
            const newCarryForwardRecords = carryForwardRecords.filter((sale) => !existingSaleIds.has(String(sale.id)));
            if (newCarryForwardRecords.length) {
                wholeDairySales.push(...newCarryForwardRecords);
                localStorage.setItem(STORAGE_KEY_WHOLE_DAIRY_SALES, JSON.stringify(wholeDairySales));
            }
            const nextYearBalance = readStoredJson(STORAGE_KEY_BALANCE_SHEET_OPENING, {});
            Object.assign(nextYearBalance, {
                retailReceivablesOpening: Math.max(0, openingRetailReceivables),
                wholeDairyReceivablesOpening: Math.max(0, openingWholeDairyReceivables),
                farmerSavingsOpening: Math.max(0, openingSavingsPayable),
            });
            localStorage.setItem(STORAGE_KEY_BALANCE_SHEET_OPENING, JSON.stringify(nextYearBalance));
            const openingLoans = farmers.filter((farmer) => Number(openingLoanBalances.get(String(farmer.code)) || 0) > 0)
                .map((farmer) => ({ id: `opening-${year.id}-${farmer.code}`, farmerCode: farmer.code, date: start.split('-').reverse().join('/'), type: 'वर्षारंभ शिल्लक', amount: Number(openingLoanBalances.get(String(farmer.code))), note: 'मागील आर्थिक वर्षातून पुढे आलेली शिल्लक' }));
            const existing = new Set(loans.map((loan) => String(loan.id)));
            const newOpeningLoans = openingLoans.filter((loan) => !existing.has(String(loan.id)));
            if (newOpeningLoans.length) {
                loans.push(...newOpeningLoans);
                localStorage.setItem(STORAGE_KEY_LOANS, JSON.stringify(loans));
            }
            window.renderAllDairyData?.();
            window.switchTab?.('milk-collection');
            if (errorTarget === 'required-year-error') document.getElementById('financial-year-required').classList.add('hidden');
            populateFinancialYearSelect(await window.gayatriCloud.listYears());
            return year;
        }

        async function createFinancialYear(event) {
            event.preventDefault();
            try {
                const year = await saveFinancialYear(
                    document.getElementById('new-financial-year-label').value,
                    document.getElementById('new-financial-year-start').value,
                    document.getElementById('new-financial-year-end').value,
                );
                document.getElementById('financial-year-form').reset();
                showToast(`${year.label} आर्थिक वर्ष तयार केले.`, 'success');
            } catch (error) { showToast(error.message || 'आर्थिक वर्ष तयार करता आले नाही.', 'danger'); }
        }

        async function createInitialFinancialYear(event) {
            event.preventDefault();
            const error = document.getElementById('required-year-error');
            error.classList.add('hidden');
            try {
                const year = await saveFinancialYear(
                    document.getElementById('required-year-label').value,
                    document.getElementById('required-year-start').value,
                    document.getElementById('required-year-end').value,
                    'required-year-error',
                );
                showToast(`${year.label} आर्थिक वर्ष तयार झाले.`, 'success');
            } catch (reason) {
                error.textContent = reason.message || 'आर्थिक वर्ष तयार करता आले नाही.';
                error.classList.remove('hidden');
            }
        }

        function readBalanceSheetClosing() {
            const current = readStoredJson(STORAGE_KEY_BALANCE_SHEET_OPENING, {});
            const fields = {
                cash: 'bs-opening-cash', bank: 'bs-opening-bank', stock: 'bs-opening-stock',
                fixedAssets: 'bs-opening-fixed-assets', otherAssets: 'bs-opening-other-assets',
                supplierPayables: 'bs-opening-supplier-payables', otherLiabilities: 'bs-opening-other-liabilities',
            };
            for (const [key, id] of Object.entries(fields)) {
                const input = document.getElementById(id);
                if (input && input.value !== '') current[key] = Number(input.value) || 0;
                else if (input && current[key] != null) input.value = current[key];
            }
            return current;
        }

        function calculateBalanceSheet() {
            const closing = readBalanceSheetClosing();
            const year = window.gayatriCurrentFinancialYear;
            const inYear = (record) => recordIsInFinancialYear(record, year?.start_date, year?.end_date);
            const yearSales = sales.filter(inYear);
            const yearCustomerTransactions = custTransactions.filter(inYear);
            const yearWholeSales = wholeDairySales.filter(inYear);
            const yearLoans = loans.filter(inYear);
            const yearCollections = collections.filter(inYear);
            const yearExpenses = expenses.filter(inYear);
            const openingRetailReceivables = Number(closing.retailReceivablesOpening || 0);
            const retailCreditSales = yearSales.filter((sale) => sale.saleCategory === 'रजिस्टर ग्राहक' && sale.payMode === 'Credit')
                .reduce((total, sale) => total + Number(sale.total || 0), 0);
            const retailPayments = yearCustomerTransactions.filter((transaction) => transaction.type === 'बिल जमा')
                .reduce((total, transaction) => total + Number(transaction.amount || 0), 0);
            const retailReceivables = Math.max(0, openingRetailReceivables + retailCreditSales - retailPayments);
            const customerAdvancePayable = Math.max(0, retailPayments - openingRetailReceivables - retailCreditSales);
            const wholeDairyReceivables = Math.max(0, Number(closing.wholeDairyReceivablesOpening || 0)
                + yearWholeSales.filter((sale) => sale.payType === 'Credit' && sale.isPaid !== true)
                    .reduce((total, sale) => total + Number(sale.total || 0), 0));
            const receivables = retailReceivables + wholeDairyReceivables;
            const farmerLoans = Math.max(0, yearLoans.reduce((total, loan) => total
                + ((loan.type === 'वाटप' || loan.type === 'वर्षारंभ शिल्लक') ? Number(loan.amount || 0) : -Number(loan.amount || 0)), 0));
            const assets = [closing.cash, closing.bank, closing.stock, closing.fixedAssets, closing.otherAssets, receivables, farmerLoans].reduce((total, amount) => total + Number(amount || 0), 0);
            const savingsPayable = Math.max(0, Number(closing.farmerSavingsOpening || 0)
                + yearCollections.reduce((total, collection) => total + Number(collection.savingsDed || 0), 0));
            const liabilities = Number(closing.supplierPayables || 0) + Number(closing.otherLiabilities || 0) + savingsPayable + customerAdvancePayable;
            const equity = assets - liabilities;
            const revenue = yearSales.reduce((total, sale) => total + Number(sale.total || 0), 0)
                + yearWholeSales.filter((sale) => sale.isCarryForward !== true).reduce((total, sale) => total + Number(sale.total || 0), 0);
            const milkCost = yearCollections.reduce((total, item) => total + Number(item.gross || 0), 0);
            const expenseTotal = yearExpenses.reduce((total, item) => total + Number(item.amount || 0), 0);
            return { closing, receivables, retailReceivables, wholeDairyReceivables, customerAdvancePayable, farmerLoans, savingsPayable, assets, liabilities, equity, revenue, milkCost, expenseTotal, profit: revenue - milkCost - expenseTotal };
        }

        function renderBalanceSheetPreview() {
            const container = document.getElementById('balance-sheet-preview');
            if (!container || !window.gayatriIsAdmin) return;
            const report = calculateBalanceSheet();
            container.innerHTML = [
                ['एकूण मालमत्ता', report.assets], ['एकूण देणी', report.liabilities],
                ['मालकाचे भांडवल / राखीव (शिल्लक)', report.equity], ['वर्षाचा नफा / तोटा', report.profit],
            ].map(([title, amount]) => `<div class="rounded-lg border border-white bg-white p-3"><span class="block text-xs text-gray-500">${escapeHtml(title)}</span><strong class="text-lg text-[#1a5f7a]">${money(amount)}</strong></div>`).join('');
        }

        function saveBalanceSheetOpening() {
            const closing = readBalanceSheetClosing();
            localStorage.setItem(STORAGE_KEY_BALANCE_SHEET_OPENING, JSON.stringify(closing));
            renderBalanceSheetPreview();
            showToast('ताळेबंद दिनांकाची शिल्लक जतन केली.', 'success');
        }

        function exportBalanceSheetPdf() {
            const report = calculateBalanceSheet();
            const year = window.gayatriCurrentFinancialYear;
            const period = year ? `${year.start_date} ते ${year.end_date}` : 'निवडलेले आर्थिक वर्ष';
            const rows = [
                ['रोख रक्कम', money(report.closing.cash)], ['बँक शिल्लक', money(report.closing.bank)],
                ['दूध / इतर साठा', money(report.closing.stock)], ['स्थिर मालमत्ता', money(report.closing.fixedAssets)],
                ['इतर मालमत्ता', money(report.closing.otherAssets)], ['नोंदणीकृत ग्राहकांकडून येणे', money(report.retailReceivables)],
                ['होल डेअरी खरेदीदारांकडून येणे', money(report.wholeDairyReceivables)],
                ['उत्पादक कर्ज / अ‍ॅडव्हान्स येणे', money(report.farmerLoans)], ['एकूण मालमत्ता', money(report.assets)],
                ['उत्पादकांची न भरलेली बिले', money(report.closing.supplierPayables)], ['उत्पादक बचत देणी', money(report.savingsPayable)],
                ['ग्राहक आगाऊ जमा', money(report.customerAdvancePayable)], ['इतर देणी', money(report.closing.otherLiabilities)], ['एकूण देणी', money(report.liabilities)],
                ['मालकाचे भांडवल / राखीव (मालमत्ता − देणी)', money(report.equity)],
                ['वर्षातील दूध विक्री उत्पन्न', money(report.revenue)], ['दूध खरेदी / संकलन रक्कम', money(report.milkCost)],
                ['वर्षातील खर्च', money(report.expenseTotal)], ['अंदाजित नफा / (तोटा)', money(report.profit)],
            ];
            const note = '<p style="font-size:9px;color:#64748b;margin-top:10px">आंतरिक व्यवस्थापन ताळेबंद. नोंदणीकृत ग्राहक बाकी, डेअरी खरेदीदार बाकी, उत्पादक कर्ज व बचत निवडलेल्या आर्थिक वर्षाच्या प्रारंभिक शिल्लकी व व्यवहारांवरून मोजली आहेत. रोख, बँक, साठा, स्थिर मालमत्ता, उत्पादक देणी व इतर देणी वापरकर्त्याने नोंदवलेल्या शिल्लकीवर आधारित आहेत. मालकाचे भांडवल मालमत्ता वजा देणी या अवशिष्ट पद्धतीने दाखवले आहे.</p>';
            printA4Report('ताळेबंद (Balance Sheet)', period, reportKeyValueTable(rows) + note);
        }

        function exportLoanSummaryPdf() {
            const rows = farmers.map((farmer) => {
                const items = loans.filter((loan) => loan.farmerCode === farmer.code);
                const given = items.filter((loan) => loan.type === 'वाटप' || loan.type === 'वर्षारंभ शिल्लक').reduce((total, loan) => total + Number(loan.amount || 0), 0);
                const recovered = items.filter((loan) => loan.type !== 'वाटप' && loan.type !== 'वर्षारंभ शिल्लक').reduce((total, loan) => total + Number(loan.amount || 0), 0);
                return [farmer.code, farmer.name, money(given), money(recovered), money(farmer.loanBalance)];
            });
            const detail = loans.map((loan) => [loan.date, farmers.find((farmer) => farmer.code === loan.farmerCode)?.name || loan.farmerCode, loan.type, loan.note || '-', money(loan.amount)]);
            const html = reportSection('उत्पादकनिहाय कर्ज शिल्लक', reportTable(['कोड', 'उत्पादक', 'एकूण कर्ज / आरंभीची शिल्लक', 'वसुली', 'सध्याची बाकी'], rows))
                + reportSection('सर्व कर्ज व्यवहार', reportTable(['तारीख', 'उत्पादक', 'व्यवहार', 'तपशील', 'रक्कम'], detail));
            const year = window.gayatriCurrentFinancialYear;
            printA4Report('कर्ज व अ‍ॅडव्हान्सचा संपूर्ण सारांश', year?.label || '', html);
        }

        function exportBonusPdf() {
            calculateBonusAll();
            const ratePerLiter = Number(document.getElementById('bonus-rate-input')?.value || 0);
            const totalLiters = bonusSummaryCache.reduce((total, item) => total + item.liters, 0);
            const totalBill = bonusSummaryCache.reduce((total, item) => total + item.bill, 0);
            const totalBonus = bonusSummaryCache.reduce((total, item) => total + item.bonus, 0);
            const headers = ['कोड', 'उत्पादक', 'एकूण दूध लिटर', 'दूध बिल ₹', 'बोनस दर ₹/लि.', 'देय बोनस ₹', 'शेतकरी स्वाक्षरी'];
            const dataRows = bonusSummaryCache.map((item) => [
                item.code, item.name, `${item.liters.toFixed(2)} L`, money(item.bill), `${money(item.rate)} / L`, money(item.bonus), '',
            ]);
            const rows = dataRows.map((row) => `<tr>${row.map((value, index) => `<td style="border:1px solid #64748b;padding:7px;${index === 6 ? 'height:26px;' : ''}">${escapeHtml(value)}</td>`).join('')}</tr>`).join('');
            const html = `<table style="width:100%;border-collapse:collapse;table-layout:fixed;font-family:Inter,sans-serif;font-size:11.5px;line-height:1.3">
                <thead><tr>${headers.map((value) => `<th style="border:1px solid #64748b;padding:7px;background:#eaf3f6;text-align:left">${escapeHtml(value)}</th>`).join('')}</tr></thead>
                <tbody>${rows || '<tr><td colspan="7" style="border:1px solid #64748b;padding:12px;text-align:center">नोंदी उपलब्ध नाहीत</td></tr>'}</tbody>
                <tfoot><tr style="font-weight:800;background:#fff7ed"><td colspan="2" style="border:1px solid #64748b;padding:7px">एकूण</td><td style="border:1px solid #64748b;padding:7px">${totalLiters.toFixed(2)} L</td><td style="border:1px solid #64748b;padding:7px">${money(totalBill)}</td><td style="border:1px solid #64748b;padding:7px">${money(ratePerLiter)} / L</td><td style="border:1px solid #64748b;padding:7px">${money(totalBonus)}</td><td style="border:1px solid #64748b;padding:7px"></td></tr></tfoot>
            </table>`;
            const year = window.gayatriCurrentFinancialYear;
            printA4Report(`वार्षिक बोनस गणक (${money(ratePerLiter)} प्रति लिटर)`, year?.label || '', html);
        }

        function showToast(msg, type = "success") {
            const toast = document.getElementById('toast-message');
            const toastText = document.getElementById('toast-text');
            const toastIcon = document.getElementById('toast-icon');

            if (!toast || !toastText || !toastIcon) return;

            toastText.innerText = msg;
            toast.className = "mb-4 p-4 rounded-lg shadow-md border text-sm font-medium flex items-center justify-between transition-all duration-300 no-print ";

            if (type === "success") {
                toast.classList.add("bg-green-50", "border-green-200", "text-green-800");
                toastIcon.className = "fa-solid fa-circle-check text-lg text-green-600";
            } else if (type === "danger") {
                toast.classList.add("bg-red-50", "border-red-200", "text-red-800");
                toastIcon.className = "fa-solid fa-circle-xmark text-lg text-red-600";
            } else if (type === "warning") {
                toast.classList.add("bg-yellow-50", "border-yellow-200", "text-yellow-800");
                toastIcon.className = "fa-solid fa-triangle-exclamation text-lg text-yellow-600";
            }

            toast.classList.remove('hidden');
            setTimeout(() => { hideToast(); }, 3500);
        }

        function hideToast() {
            const toast = document.getElementById('toast-message');
            if (toast) toast.classList.add('hidden');
        }
    
