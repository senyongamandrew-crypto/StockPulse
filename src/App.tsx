import { useEffect, useState } from 'react';
import { AppHeader } from './components/AppHeader';
import { BottomNav } from './components/BottomNav';
import { FieldExpenseSheet } from './components/FieldExpenseSheet';
import { ReceiptSheet } from './components/ReceiptSheet';
import { SyncStatusSheet } from './components/SyncStatusSheet';
import { Toast } from './components/Toast';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useStockPulse } from './hooks/useStockPulse';
import { BalanceScreen } from './screens/BalanceScreen';
import { CatalogScreen } from './screens/CatalogScreen';
import { LoadOutScreen } from './screens/LoadOutScreen';
import { PosScreen } from './screens/PosScreen';
import { PromosScreen } from './screens/PromosScreen';
import { RouteScreen } from './screens/RouteScreen';
import type { PaymentCollection, Shop, TabId } from './types/domain';

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>('load-out');
  const [focusProductId, setFocusProductId] = useState<string | null>(null);
  const [preselectedShop, setPreselectedShop] = useState<Shop | null>(null);
  const [syncSheetOpen, setSyncSheetOpen] = useState(false);
  const [expenseSheetOpen, setExpenseSheetOpen] = useState(false);
  const [paymentReceipt, setPaymentReceipt] = useState<PaymentCollection | null>(null);
  const [stockBarcode, setStockBarcode] = useState<string | null>(null);
  const { isOnline, isPersisted } = useOnlineStatus();
  const pulse = useStockPulse();

  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      void navigator.storage.persist().catch(() => undefined);
    }
  }, []);

  if (pulse.loading) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-6 text-center">
        <img
          src="/logo.png"
          alt="StockPulse"
          className="h-16 w-16 rounded-2xl object-contain"
        />
        <h1 className="mt-4 text-[18px] font-bold tracking-tight text-ink">StockPulse</h1>
        <p className="mt-1 text-[13px] font-medium text-ink-muted">
          Loading offline catalog &amp; route ledger...
        </p>
      </div>
    );
  }

  if (pulse.error || !pulse.settings || !pulse.activeDay) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-6 text-center">
        <h1 className="text-[18px] font-bold text-ink">Storage Unavailable</h1>
        <p className="mt-2 max-w-xs text-[13px] text-ink-secondary">
          {pulse.error ?? 'Could not initialize the local IndexedDB database.'}
        </p>
        <button
          type="button"
          onClick={() => void pulse.reload()}
          className="mt-5 min-h-[46px] rounded-xl bg-accent px-5 text-[14px] font-bold text-surface"
        >
          Retry
        </button>
      </div>
    );
  }

  const paymentShop = paymentReceipt
    ? pulse.shops.find((s) => s.id === paymentReceipt.shopId) ?? null
    : null;

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <AppHeader
        dayId={pulse.activeDay.id}
        status={pulse.activeDay.status}
        depotName={pulse.settings.depotName}
        routeLabel={pulse.settings.routeLabel}
        isOnline={isOnline}
        syncSummary={pulse.syncSummary}
        isSyncing={pulse.isSyncing}
        onOpenSync={() => setSyncSheetOpen(true)}
      />

      <main className="mx-auto max-w-lg pb-[76px]">
        {activeTab === 'load-out' && (
          <LoadOutScreen
            activeDay={pulse.activeDay}
            products={pulse.products}
            summary={pulse.summary}
            onSetOpeningUnits={pulse.setOpeningUnits}
            onLockDay={pulse.lockActiveDay}
            onUnlockDay={pulse.unlockActiveDay}
            onAddRestocks={pulse.addRestocks}
            onShowToast={pulse.showToast}
            onOpenCatalogForSku={(productId) => {
              setFocusProductId(productId);
              setActiveTab('catalog');
            }}
          />
        )}

        {activeTab === 'sell' && (
          <PosScreen
            activeDay={pulse.activeDay}
            products={pulse.products}
            promotions={pulse.promotions}
            daySales={pulse.activeDaySales}
            shops={pulse.shops}
            creditSummaryByShopId={pulse.creditSummaryByShopId}
            settings={pulse.settings}
            preselectedShop={preselectedShop}
            onClearPreselectedShop={() => setPreselectedShop(null)}
            summary={pulse.summary}
            onRecordSale={pulse.recordSale}
            onVoidSale={pulse.voidSale}
            onNavigate={setActiveTab}
            onShowToast={pulse.showToast}
            canAddStock={pulse.settings.operatorRole !== 'salesman'}
            onOpenStockWithBarcode={(barcode) => {
              setStockBarcode(barcode);
              setActiveTab('catalog');
            }}
          />
        )}

        {activeTab === 'route' && (
          <RouteScreen
            activeDayId={pulse.activeDay.id}
            shops={pulse.shops}
            shopMetricsById={pulse.shopMetricsById}
            creditSummaryByShopId={pulse.creditSummaryByShopId}
            routeProgress={pulse.routeProgress}
            googleMapsApiKey={pulse.settings.googleMapsApiKey}
            onSaveGoogleMapsApiKey={(key) => pulse.saveSettings({ googleMapsApiKey: key })}
            onSaveShop={pulse.saveShop}
            onDeleteShop={pulse.removeShop}
            onReorderShop={pulse.reorderShop}
            onLogNoSale={pulse.logNoSaleVisit}
            onRecordPayment={async (params) => {
              const pmt = await pulse.recordPayment(params);
              if (pmt) setPaymentReceipt(pmt);
              return pmt;
            }}
            onResetToday={pulse.resetTodayVisit}
            onStartSaleForShop={(shop) => {
              setPreselectedShop(shop);
              setActiveTab('sell');
            }}
            onOpenAddExpense={() => setExpenseSheetOpen(true)}
            onShowToast={pulse.showToast}
          />
        )}

        {activeTab === 'promos' && (
          <PromosScreen
            products={pulse.products}
            promotions={pulse.promotions}
            summary={pulse.summary}
            onSavePromotion={pulse.savePromotion}
            onTogglePromotion={pulse.togglePromotion}
            onDeletePromotion={pulse.removePromotion}
            onRestoreDefaults={pulse.restorePromos}
          />
        )}

        {activeTab === 'balance' && (
          <BalanceScreen
            activeDay={pulse.activeDay}
            days={pulse.days}
            products={pulse.products}
            promotions={pulse.promotions}
            sales={pulse.sales}
            audits={pulse.audits}
            shops={pulse.shops}
            visits={pulse.visits}
            payments={pulse.payments}
            expenses={pulse.expenses}
            deposits={pulse.deposits}
            offloads={pulse.offloads}
            damagedStockLog={pulse.damagedStockLog}
            activeDayExpenses={pulse.activeDayExpenses}
            activeDayDeposits={pulse.activeDayDeposits}
            activeDayOffload={pulse.activeDayOffload}
            syncQueue={pulse.syncQueue}
            allMovements={pulse.movements}
            activeDayMovements={pulse.activeDayMovements}
            activeDayAudit={pulse.activeDayAudit}
            settings={pulse.settings}
            summary={pulse.summary}
            cash={pulse.cashReconciliation}
            stockAudit={pulse.stockAudit}
            routeProgress={pulse.routeProgress}
            isPersisted={isPersisted}
            onReverseMovement={pulse.reverseMovement}
            onSetPhysicalCount={pulse.setPhysicalCount}
            onSetActualCash={pulse.setActualCash}
            onOpenAddExpense={() => setExpenseSheetOpen(true)}
            onApproveExpense={pulse.approveExpense}
            onVoidExpense={pulse.removeFieldExpense}
            onAddDeposit={pulse.addCashDeposit}
            onToggleDepositVerification={pulse.toggleDepositVerification}
            onVoidDeposit={pulse.removeCashDeposit}
            onRecordCustomerReturn={pulse.addCustomerReturn}
            onFinalizeOffload={pulse.submitSectionOffload}
            onSaveSettings={pulse.saveSettings}
            onSelectRouteDay={pulse.selectRouteDay}
            onResetActiveDay={pulse.resetActiveDay}
            onRestoreCatalog={pulse.restoreDefaultCatalog}
            onRestoreBackup={pulse.restoreFromBackup}
            onNavigate={setActiveTab}
            onShowToast={pulse.showToast}
          />
        )}

        {activeTab === 'catalog' && (
          <CatalogScreen
            products={pulse.products}
            allMovements={pulse.movements}
            summary={pulse.summary}
            focusProductId={focusProductId}
            onClearFocus={() => setFocusProductId(null)}
            onSaveProduct={pulse.saveProduct}
            onDeleteCustom={pulse.removeCustomProduct}
            onQuickRestock={pulse.quickRestock}
            initialBarcode={stockBarcode}
            onClearInitialBarcode={() => setStockBarcode(null)}
          />
        )}
      </main>

      <BottomNav
        activeTab={activeTab}
        onChange={setActiveTab}
        loadedCount={pulse.summary.loadedSkuCount}
      />

      <SyncStatusSheet
        open={syncSheetOpen}
        isOnline={isOnline}
        isSyncing={pulse.isSyncing}
        syncQueue={pulse.syncQueue}
        syncSummary={pulse.syncSummary}
        syncEndpointUrl={pulse.settings.syncEndpointUrl ?? ''}
        lastSyncMessage={pulse.lastSyncMessage}
        onClose={() => setSyncSheetOpen(false)}
        onSyncNow={() => pulse.triggerSyncNow(false)}
        onSaveEndpoint={async (url) => {
          await pulse.saveSettings({ syncEndpointUrl: url });
        }}
        onResolveItem={pulse.resolveSyncItem}
        onClearSynced={pulse.clearSyncedQueue}
      />

      <ReceiptSheet
        sale={null}
        paymentReceipt={paymentReceipt}
        settings={pulse.settings}
        shopPhone={paymentShop?.phone}
        overdueUgx={
          paymentShop
            ? pulse.creditSummaryByShopId.get(paymentShop.id)?.overdueUgx
            : undefined
        }
        onClose={() => setPaymentReceipt(null)}
        onCopied={(msg) => pulse.showToast(msg ?? 'Receipt copied.', 'ok')}
        onPrintStatus={(msg, tone) => pulse.showToast(msg, tone)}
      />

      <FieldExpenseSheet
        open={expenseSheetOpen}
        approvalThresholdUgx={pulse.settings.expenseApprovalThresholdUgx ?? 50000}
        onClose={() => setExpenseSheetOpen(false)}
        onSubmit={pulse.addFieldExpense}
      />

      {pulse.toast && (
        <Toast
          message={pulse.toast.message}
          tone={pulse.toast.tone}
          onDismiss={pulse.dismissToast}
        />
      )}
    </div>
  );
}
export default App;
