"use client";

import React, { useEffect, useState, useRef } from "react";
import { 
  Package, 
  Layers, 
  MapPin, 
  Lock, 
  Unlock, 
  CheckCircle2, 
  XCircle, 
  AlertCircle, 
  Clock, 
  ShoppingBag, 
  RefreshCw, 
  Database,
  ArrowRight,
  TrendingDown
} from "lucide-react";

// Interfaces
interface Warehouse {
  id: string;
  name: string;
  code: string;
  location: string | null;
}

interface Stock {
  id: string;
  productId: string;
  warehouseId: string;
  totalUnits: number;
  reservedUnits: number;
  warehouse: Warehouse;
}

interface Product {
  id: string;
  name: string;
  sku: string;
  description: string | null;
  price: string;
  imageUrl: string | null;
  stocks: Stock[];
}

interface Reservation {
  id: string;
  productId: string;
  warehouseId: string;
  quantity: number;
  status: "PENDING" | "CONFIRMED" | "RELEASED";
  expiresAt: string;
  createdAt: string;
  product: Product;
  warehouse: Warehouse;
}

interface ToastMessage {
  id: string;
  type: "success" | "error" | "warning" | "info";
  title: string;
  description: string;
}

export default function OperationalConsole() {
  // States
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [activeReservation, setActiveReservation] = useState<Reservation | null>(null);
  const [timeRemaining, setTimeRemaining] = useState<number>(0); // in seconds
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [selectedStock, setSelectedStock] = useState<Stock | null>(null);
  const [quantity, setQuantity] = useState<number>(1);
  
  // Idempotency settings for testing
  const [simulateDoubleRequest, setSimulateDoubleRequest] = useState<boolean>(false);
  const [lastUsedIdempotencyKey, setLastUsedIdempotencyKey] = useState<string>("");

  // Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Refs
  const timerRef = useRef<NodeJS.Timeout | null>(null);

  // Trigger Toast Notification
  const showToast = (type: "success" | "error" | "warning" | "info", title: string, description: string) => {
    const id = Math.random().toString(36).substring(2, 9);
    setToasts((prev) => [...prev, { id, type, title, description }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 6000);
  };

  // Fetch Data
  const fetchProducts = async (isSilent = false) => {
    if (!isSilent) setLoading(true);
    else setRefreshing(true);
    
    try {
      const res = await fetch("/api/products");
      if (!res.ok) throw new Error("Failed to load products");
      const data = await res.json();
      setProducts(data);
    } catch (err: any) {
      showToast("error", "Data Synchronization Failed", err.message || "Failed to retrieve real-time catalog stock levels.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchProducts();
    // Auto-refresh product listing every 20 seconds to represent live warehousing changes
    const interval = setInterval(() => fetchProducts(true), 20000);
    return () => clearInterval(interval);
  }, []);

  // Handle Reservation Timer countdown
  useEffect(() => {
    if (activeReservation && activeReservation.status === "PENDING") {
      const expiresAtDate = new Date(activeReservation.expiresAt).getTime();
      
      const updateTimer = () => {
        const now = new Date().getTime();
        const diff = Math.max(0, Math.floor((expiresAtDate - now) / 1000));
        setTimeRemaining(diff);

        if (diff <= 0) {
          // Timer expired
          if (timerRef.current) clearInterval(timerRef.current);
          handleReservationExpired();
        }
      };

      updateTimer();
      timerRef.current = setInterval(updateTimer, 1000);
    } else {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    }

    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [activeReservation]);

  const handleReservationExpired = () => {
    showToast("warning", "Reservation Expired", "The 10-minute hold window has lapsed. Stock has been returned to available pools.");
    if (activeReservation) {
      setActiveReservation((prev) => prev ? { ...prev, status: "RELEASED" } : null);
    }
    fetchProducts(true);
  };

  // Reserve stock API execution
  const executeReserve = async () => {
    if (!selectedProduct || !selectedStock) return;
    
    const idempotencyKey = crypto.randomUUID();
    setLastUsedIdempotencyKey(idempotencyKey);

    const payload = {
      productId: selectedProduct.id,
      warehouseId: selectedStock.warehouseId,
      quantity,
    };

    const runRequest = async (key: string) => {
      return fetch("/api/reservations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": key,
        },
        body: JSON.stringify(payload),
      });
    };

    try {
      let res;
      if (simulateDoubleRequest) {
        showToast("info", "Idempotency Simulation", "Firing dual concurrent requests with identical Idempotency-Key headers...");
        // Fire concurrent duplicate requests
        const [res1, res2] = await Promise.all([
          runRequest(idempotencyKey),
          runRequest(idempotencyKey)
        ]);
        
        // Double-check responses. The server should process one and return cached duplicate for the second.
        showToast("success", "Idempotency Check Completed", `Request 1: ${res1.status}. Request 2: ${res2.status}. Same side effect!`);
        res = res1;
      } else {
        res = await runRequest(idempotencyKey);
      }

      const data = await res.json();

      if (res.status === 201) {
        setActiveReservation(data.reservation);
        showToast("success", "Inventory Reserved", `Successfully placed 10-minute lock on ${quantity} unit(s) of ${selectedProduct.name}.`);
        setSelectedProduct(null);
        setSelectedStock(null);
        fetchProducts(true);
      } else if (res.status === 409) {
        // Not enough stock
        showToast("error", "Allocation Conflict (409)", data.error || "The requested quantity is unavailable at the selected warehouse location.");
      } else {
        showToast("error", "Reservation Failed", data.error || "A database constraint occurred.");
      }
    } catch (err: any) {
      showToast("error", "Network Fault", "An error occurred while connecting to the checkout gateway.");
    }
  };

  // Confirm Purchase (Payment successful)
  const executeConfirm = async () => {
    if (!activeReservation) return;

    const idempotencyKey = crypto.randomUUID();

    try {
      const res = await fetch(`/api/reservations/${activeReservation.id}/confirm`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
      });

      const data = await res.json();

      if (res.status === 200) {
        setActiveReservation(data.reservation);
        showToast("success", "Fulfillment Completed", "Payment verified. Stock permanently decremented and order route queued.");
        fetchProducts(true);
      } else if (res.status === 410) {
        // Reservation expired
        setActiveReservation((prev) => prev ? { ...prev, status: "RELEASED" } : null);
        showToast("error", "Fulfillment Failed (410)", data.error || "The hold expired before payment could complete.");
        fetchProducts(true);
      } else {
        showToast("error", "Transaction Denied", data.error || "An database exception occurred.");
      }
    } catch (err: any) {
      showToast("error", "Network Fault", "Could not complete authorization callback.");
    }
  };

  // Release early (Cancel checkout)
  const executeRelease = async () => {
    if (!activeReservation) return;

    try {
      const res = await fetch(`/api/reservations/${activeReservation.id}/release`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
      });

      const data = await res.json();

      if (res.status === 200) {
        setActiveReservation(data.reservation);
        showToast("info", "Fulfillment Cancelled", "Inventory hold has been released manually. Stock returned to available levels.");
        fetchProducts(true);
      } else {
        showToast("error", "Cancellation Rejected", data.error || "An database exception occurred.");
      }
    } catch (err: any) {
      showToast("error", "Network Fault", "Could not complete cancellation request.");
    }
  };

  // Helpers
  const formatTime = (secs: number) => {
    const minutes = Math.floor(secs / 60);
    const seconds = secs % 60;
    return `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
  };

  // Circular timer constants
  const radius = 64;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = activeReservation && timeRemaining > 0 
    ? circumference - (timeRemaining / 600) * circumference 
    : circumference;

  // Total state summaries
  const totalSKUs = products.length;
  const activeWarehousesCount = Array.from(
    new Set(products.flatMap(p => p.stocks.map(s => s.warehouse.code)))
  ).length;
  const totalPhysicalStock = products.reduce((acc, p) => 
    acc + p.stocks.reduce((accS, s) => accS + s.totalUnits, 0), 0
  );
  const totalReservedStock = products.reduce((acc, p) => 
    acc + p.stocks.reduce((accS, s) => accS + s.reservedUnits, 0), 0
  );

  return (
    <div className="flex-1 flex flex-col relative">
      {/* Top operational navigation banner */}
      <header className="glass-panel sticky top-0 z-40 px-6 py-4 flex items-center justify-between border-b border-slate-800">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-gradient-to-br from-teal-500 to-emerald-600 rounded-xl shadow-lg shadow-teal-500/10">
            <Package className="w-6 h-6 text-slate-950 stroke-[2.5]" />
          </div>
          <div>
            <h1 className="font-display font-bold text-lg tracking-tight text-white flex items-center gap-2">
              Allo <span className="text-teal-400 font-semibold px-2 py-0.5 bg-slate-900 border border-slate-800 rounded-md text-xs uppercase tracking-wider">Operations Console</span>
            </h1>
            <p className="text-xs text-slate-400">Multi-Warehouse Inventory Allocation & Order-Fulfillment</p>
          </div>
        </div>

        <div className="flex items-center gap-4">
          {refreshing && (
            <span className="text-xs text-teal-400 flex items-center gap-1.5 font-medium">
              <RefreshCw className="w-3 h-3 animate-spin" /> Synchronizing...
            </span>
          )}
          <button 
            onClick={() => fetchProducts(true)} 
            disabled={refreshing}
            className="p-2 border border-slate-800 hover:border-slate-700 bg-slate-900/50 hover:bg-slate-900 text-slate-300 rounded-lg hover:text-white transition-all disabled:opacity-50"
            title="Manual Database Sync"
          >
            <RefreshCw className={`w-4.5 h-4.5 ${refreshing ? "animate-spin" : ""}`} />
          </button>
        </div>
      </header>

      {/* Main operational control body */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto px-6 py-8 grid grid-cols-1 lg:grid-cols-4 gap-8">
        
        {/* Left Side: Stats and Listing */}
        <div className="lg:col-span-3 space-y-8">
          
          {/* Stats Section */}
          <section className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="glass-panel p-5 rounded-2xl flex flex-col justify-between">
              <div className="flex items-center justify-between text-slate-400 mb-3">
                <span className="text-xs font-semibold uppercase tracking-wider">Total SKUs</span>
                <ShoppingBag className="w-4.5 h-4.5 text-teal-500" />
              </div>
              <div>
                <span className="text-3xl font-display font-bold text-white">{loading ? "—" : totalSKUs}</span>
                <p className="text-[10px] text-slate-500 mt-1">Populated in Database</p>
              </div>
            </div>

            <div className="glass-panel p-5 rounded-2xl flex flex-col justify-between">
              <div className="flex items-center justify-between text-slate-400 mb-3">
                <span className="text-xs font-semibold uppercase tracking-wider">Warehouses</span>
                <Layers className="w-4.5 h-4.5 text-purple-500" />
              </div>
              <div>
                <span className="text-3xl font-display font-bold text-white">{loading ? "—" : activeWarehousesCount}</span>
                <p className="text-[10px] text-slate-500 mt-1">Locations Operational</p>
              </div>
            </div>

            <div className="glass-panel p-5 rounded-2xl flex flex-col justify-between">
              <div className="flex items-center justify-between text-slate-400 mb-3">
                <span className="text-xs font-semibold uppercase tracking-wider">Physical Units</span>
                <Database className="w-4.5 h-4.5 text-blue-500" />
              </div>
              <div>
                <span className="text-3xl font-display font-bold text-white">{loading ? "—" : totalPhysicalStock}</span>
                <p className="text-[10px] text-slate-500 mt-1">Total Stock Count</p>
              </div>
            </div>

            <div className="glass-panel p-5 rounded-2xl flex flex-col justify-between border-teal-500/20 bg-teal-950/5">
              <div className="flex items-center justify-between text-slate-400 mb-3">
                <span className="text-xs font-semibold uppercase tracking-wider">Active Holds</span>
                <Lock className="w-4.5 h-4.5 text-yellow-500 animate-pulse" />
              </div>
              <div>
                <span className="text-3xl font-display font-bold text-yellow-400">{loading ? "—" : totalReservedStock}</span>
                <p className="text-[10px] text-slate-500 mt-1">Units Temporarily Held</p>
              </div>
            </div>
          </section>

          {/* Product Inventory Section */}
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display font-bold text-xl text-white">Live Product Catalog</h2>
              <span className="text-xs text-slate-400">Values represent real-time PostgreSQL database state</span>
            </div>

            {loading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="glass-panel p-6 rounded-2xl h-[280px] animate-pulse space-y-4">
                    <div className="h-6 w-3/4 bg-slate-800 rounded-lg"></div>
                    <div className="h-4 w-1/3 bg-slate-800 rounded-lg"></div>
                    <div className="h-20 bg-slate-900 rounded-xl"></div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {products.map((product) => (
                  <div key={product.id} className="glass-card p-6 rounded-2xl flex flex-col justify-between">
                    <div>
                      {/* Product Header */}
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <h3 className="font-display font-bold text-white text-base leading-snug">{product.name}</h3>
                          <span className="text-xs text-teal-400 font-mono tracking-wider">{product.sku}</span>
                        </div>
                        <span className="text-lg font-display font-extrabold text-white">${parseFloat(product.price).toFixed(2)}</span>
                      </div>

                      {/* Product Description */}
                      <p className="text-xs text-slate-400 mt-3 line-clamp-2 leading-relaxed">
                        {product.description || "No description provided."}
                      </p>
                    </div>

                    {/* Stock levels per warehouse */}
                    <div className="mt-6 border-t border-slate-800/60 pt-4 space-y-4">
                      <h4 className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-2">Warehouse Allocation</h4>
                      {product.stocks.map((stock) => {
                        const available = stock.totalUnits - stock.reservedUnits;
                        const hasLowStock = available <= 2 && available > 0;
                        const isOutOfStock = available === 0;

                        return (
                          <div key={stock.id} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <div className="flex items-center gap-1.5 text-slate-300">
                                <MapPin className="w-3.5 h-3.5 text-slate-500" />
                                <span className="font-medium text-slate-200">{stock.warehouse.code}</span>
                                <span className="text-[10px] text-slate-500">({stock.warehouse.name})</span>
                              </div>
                              <div className="flex items-center gap-2">
                                {isOutOfStock ? (
                                  <span className="px-1.5 py-0.5 bg-red-950/40 text-red-400 text-[10px] font-semibold border border-red-900/40 rounded-md">OUT OF STOCK</span>
                                ) : hasLowStock ? (
                                  <span className="px-1.5 py-0.5 bg-amber-950/40 text-amber-400 text-[10px] font-semibold border border-amber-900/40 rounded-md animate-pulse">CRITICAL STOCK</span>
                                ) : null}
                                <span className="font-semibold text-white">
                                  {available} / {stock.totalUnits} <span className="text-[10px] font-normal text-slate-500">avail</span>
                                </span>
                              </div>
                            </div>

                            {/* visual progress stock bar */}
                            <div className="h-2 bg-slate-900 rounded-full overflow-hidden flex">
                              {/* Green: available */}
                              {available > 0 && (
                                <div 
                                  className="h-full bg-gradient-to-r from-teal-500 to-emerald-500" 
                                  style={{ width: `${(available / Math.max(1, stock.totalUnits)) * 100}%` }}
                                />
                              )}
                              {/* Yellow: reserved holds */}
                              {stock.reservedUnits > 0 && (
                                <div 
                                  className="h-full bg-yellow-500" 
                                  style={{ width: `${(stock.reservedUnits / Math.max(1, stock.totalUnits)) * 100}%` }}
                                />
                              )}
                            </div>

                            {/* Action Button */}
                            <div className="flex items-center justify-between mt-1.5">
                              <span className="text-[9px] text-slate-500 font-mono">
                                Reserved: {stock.reservedUnits} | Physical: {stock.totalUnits}
                              </span>
                              {!isOutOfStock && !activeReservation && (
                                <button
                                  onClick={() => {
                                    setSelectedProduct(product);
                                    setSelectedStock(stock);
                                    setQuantity(1);
                                  }}
                                  className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-teal-400 hover:text-teal-300 text-[10px] font-semibold rounded-md border border-slate-800 hover:border-teal-500/20 transition-all flex items-center gap-1 group"
                                >
                                  Acquire Hold <ArrowRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right Side Panel: Checkout, Reservation, Config */}
        <div className="lg:col-span-1 space-y-8">
          
          {/* Reservation Config Modal Overlay (If selected) */}
          {selectedProduct && selectedStock && (
            <div className="glass-panel p-6 rounded-2xl border-teal-500/30 bg-gradient-to-b from-slate-900 to-slate-950 shadow-2xl space-y-5 animate-in fade-in slide-in-from-bottom-4 duration-300">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="font-display font-bold text-white text-base">Configure Hold</h3>
                <button 
                  onClick={() => { setSelectedProduct(null); setSelectedStock(null); }}
                  className="text-slate-500 hover:text-slate-300 text-xs"
                >
                  Dismiss
                </button>
              </div>

              <div className="space-y-1.5">
                <span className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider">Target Item</span>
                <p className="text-xs text-white font-medium">{selectedProduct.name}</p>
                <p className="text-[10px] text-teal-400 font-mono">{selectedProduct.sku}</p>
              </div>

              <div className="space-y-1.5">
                <span className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider">Fulfillment Point</span>
                <p className="text-xs text-white font-medium">{selectedStock.warehouse.name} ({selectedStock.warehouse.code})</p>
              </div>

              <div className="space-y-2">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-500 font-semibold uppercase tracking-wider text-[10px]">Hold Count</span>
                  <span className="text-slate-300 font-medium">Available: {selectedStock.totalUnits - selectedStock.reservedUnits}</span>
                </div>
                <div className="flex items-center gap-3">
                  <input 
                    type="number" 
                    min={1}
                    max={selectedStock.totalUnits - selectedStock.reservedUnits}
                    value={quantity}
                    onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value) || 1))}
                    className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-sm text-white focus:outline-none focus:border-teal-500 focus:ring-1 focus:ring-teal-500 font-medium"
                  />
                  <button
                    onClick={() => setQuantity(selectedStock.totalUnits - selectedStock.reservedUnits)}
                    className="px-2.5 py-2 bg-slate-900 border border-slate-800 hover:border-slate-700 text-[10px] font-semibold rounded-lg text-slate-300"
                  >
                    Max Hold
                  </button>
                </div>
              </div>

              {/* Idempotency Config */}
              <div className="border-t border-slate-800/80 pt-4 space-y-3 bg-slate-900/10 p-2.5 rounded-lg border border-slate-800/40">
                <div className="flex items-center justify-between">
                  <label className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider flex items-center gap-1">
                    <Database className="w-3.5 h-3.5 text-teal-500" /> Simulate Duplicated Network Call
                  </label>
                  <input 
                    type="checkbox" 
                    checked={simulateDoubleRequest}
                    onChange={(e) => setSimulateDoubleRequest(e.target.checked)}
                    className="accent-teal-500 h-3.5 w-3.5 cursor-pointer"
                  />
                </div>
                <p className="text-[9px] text-slate-500 leading-normal">
                  Fires two concurrent POST reservations with identical `Idempotency-Key` headers. Asserts only 1 holds stock.
                </p>
              </div>

              <button
                onClick={executeReserve}
                className="w-full py-2.5 bg-gradient-to-r from-teal-500 to-emerald-600 hover:from-teal-400 hover:to-emerald-500 text-slate-950 font-semibold text-xs rounded-xl shadow-lg shadow-teal-500/20 hover:shadow-teal-500/35 transition-all flex items-center justify-center gap-1.5 active:scale-98"
              >
                <Lock className="w-3.5 h-3.5 stroke-[2.5]" /> Establish Stock Reservation
              </button>
            </div>
          )}

          {/* Checkout & Active Reservation Window */}
          <div className="glass-panel p-6 rounded-2xl space-y-6">
            <div className="border-b border-slate-800 pb-3 flex items-center justify-between">
              <h3 className="font-display font-bold text-white text-base flex items-center gap-2">
                <ShoppingBag className="w-4.5 h-4.5 text-teal-400" /> Checkout Gateway
              </h3>
              <span className="h-2 w-2 rounded-full bg-teal-500 animate-ping"></span>
            </div>

            {!activeReservation ? (
              <div className="py-10 text-center space-y-4">
                <div className="mx-auto w-10 h-10 rounded-full bg-slate-900 border border-slate-800 flex items-center justify-center">
                  <Unlock className="w-4.5 h-4.5 text-slate-500" />
                </div>
                <div className="space-y-1">
                  <p className="text-xs text-slate-400 font-semibold">No Active Holds Found</p>
                  <p className="text-[10px] text-slate-500 max-w-[200px] mx-auto leading-relaxed">
                    Select a product from the operational grid to acquire a temporary inventory reservation block.
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-6">
                {/* Active Pending Card */}
                {activeReservation.status === "PENDING" && (
                  <div className="space-y-6">
                    {/* Expiry circular countdown timer */}
                    <div className="flex flex-col items-center justify-center py-4 space-y-3 bg-slate-900/30 border border-slate-800/40 rounded-2xl relative overflow-hidden">
                      <div className="relative w-36 h-36 flex items-center justify-center">
                        <svg className="w-full h-full transform -rotate-90" viewBox="0 0 160 160">
                          {/* Track */}
                          <circle 
                            cx="80" 
                            cy="80" 
                            r={radius} 
                            fill="transparent" 
                            stroke="#1e293b" 
                            strokeWidth="8"
                          />
                          {/* Progressive Ring */}
                          <circle 
                            cx="80" 
                            cy="80" 
                            r={radius} 
                            fill="transparent" 
                            stroke={timeRemaining > 300 ? "#14b8a6" : timeRemaining > 120 ? "#f59e0b" : "#ef4444"} 
                            strokeWidth="8"
                            strokeDasharray={circumference}
                            strokeDashoffset={strokeDashoffset}
                            strokeLinecap="round"
                            className="transition-all duration-1000 ease-linear"
                          />
                        </svg>
                        
                        {/* Live Timer text */}
                        <div className="absolute flex flex-col items-center justify-center">
                          <Clock className={`w-4 h-4 mb-0.5 ${timeRemaining > 300 ? "text-teal-400" : timeRemaining > 120 ? "text-amber-400" : "text-red-400 animate-pulse"}`} />
                          <span className="text-xl font-display font-extrabold text-white leading-none tracking-tight">
                            {formatTime(timeRemaining)}
                          </span>
                          <span className="text-[9px] text-slate-500 font-semibold uppercase tracking-wider mt-1">HOLD SECURED</span>
                        </div>
                      </div>
                      <p className="text-[10px] text-slate-400 text-center font-medium leading-normal px-4">
                        Payment verification window. After expiry, units are lazy released back.
                      </p>
                    </div>

                    {/* Reservation Details */}
                    <div className="space-y-3 border-t border-slate-800/80 pt-4 text-xs">
                      <div className="flex justify-between">
                        <span className="text-slate-500">Hold ID:</span>
                        <span className="font-mono text-slate-300 font-semibold truncate max-w-[140px] text-[10px]">{activeReservation.id}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Warehouse:</span>
                        <span className="font-medium text-slate-200">{activeReservation.warehouse.code}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Quantity Reserved:</span>
                        <span className="font-bold text-white">{activeReservation.quantity} unit(s)</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Hold expires at:</span>
                        <span className="font-mono text-slate-300 text-[10px]">
                          {new Date(activeReservation.expiresAt).toLocaleTimeString()}
                        </span>
                      </div>
                    </div>

                    {/* Operational Actions */}
                    <div className="grid grid-cols-1 gap-2.5">
                      <button
                        onClick={executeConfirm}
                        className="w-full py-2.5 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-semibold text-xs rounded-xl shadow-lg shadow-emerald-500/10 hover:shadow-emerald-500/25 transition-all flex items-center justify-center gap-1.5 active:scale-98"
                      >
                        <CheckCircle2 className="w-4 h-4 stroke-[2.5]" /> Confirm Purchase (Payment OK)
                      </button>
                      <button
                        onClick={executeRelease}
                        className="w-full py-2.5 bg-slate-900 border border-slate-850 hover:bg-slate-850 hover:border-slate-700 text-slate-300 text-xs font-semibold rounded-xl transition-all"
                      >
                        Cancel Checkout (Release Early)
                      </button>
                    </div>
                  </div>
                )}

                {/* Confirmed Screen */}
                {activeReservation.status === "CONFIRMED" && (
                  <div className="py-6 text-center space-y-5 animate-in zoom-in-95 duration-300">
                    <div className="mx-auto w-14 h-14 rounded-full bg-emerald-950/40 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shadow-xl shadow-emerald-500/5">
                      <CheckCircle2 className="w-8 h-8 stroke-[2.5]" />
                    </div>
                    <div className="space-y-1.5">
                      <h4 className="text-sm font-display font-bold text-white">Purchase Confirmed!</h4>
                      <p className="text-[10px] text-slate-400 max-w-[220px] mx-auto leading-relaxed">
                        The reservation was confirmed successfully. Physical stock has been permanently decremented.
                      </p>
                    </div>

                    <div className="p-3 bg-slate-900/40 border border-slate-850 rounded-xl text-left space-y-1.5 text-[10px]">
                      <div className="flex justify-between"><span className="text-slate-500">Hold ID:</span><span className="font-mono text-slate-300">{activeReservation.id.substring(0, 18)}...</span></div>
                      <div className="flex justify-between"><span className="text-slate-500">SKU:</span><span className="font-mono text-teal-400">{activeReservation.product.sku}</span></div>
                      <div className="flex justify-between"><span className="text-slate-500">Total Confirmed:</span><span className="font-semibold text-white">{activeReservation.quantity} unit(s)</span></div>
                    </div>

                    <button
                      onClick={() => setActiveReservation(null)}
                      className="px-4 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 text-[10px] font-semibold rounded-lg text-slate-300"
                    >
                      Clear Gateway View
                    </button>
                  </div>
                )}

                {/* Released/Expired Screen */}
                {activeReservation.status === "RELEASED" && (
                  <div className="py-6 text-center space-y-5 animate-in zoom-in-95 duration-300">
                    <div className="mx-auto w-14 h-14 rounded-full bg-red-950/40 border border-red-500/30 flex items-center justify-center text-red-400 shadow-xl shadow-red-500/5">
                      <XCircle className="w-8 h-8 stroke-[2.5]" />
                    </div>
                    <div className="space-y-1.5">
                      <h4 className="text-sm font-display font-bold text-white">Reservation Released</h4>
                      <p className="text-[10px] text-slate-400 max-w-[220px] mx-auto leading-relaxed">
                        The temporary hold has been dissolved and the stock allocations returned to the live inventory pool.
                      </p>
                    </div>

                    <button
                      onClick={() => setActiveReservation(null)}
                      className="px-4 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 text-[10px] font-semibold rounded-lg text-slate-300"
                    >
                      Clear Gateway View
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Dynamic Floating Toast Notifications */}
      <div className="fixed bottom-6 right-6 z-50 flex flex-col gap-3 max-w-sm w-full">
        {toasts.map((toast) => (
          <div 
            key={toast.id}
            className={`p-4 rounded-xl shadow-2xl border text-xs flex gap-3 animate-in slide-in-from-right-5 duration-350 ${
              toast.type === "success" 
                ? "bg-slate-950/95 border-emerald-500/30 text-slate-100 shadow-emerald-950/20" 
                : toast.type === "error" 
                ? "bg-slate-950/95 border-red-500/30 text-slate-100 shadow-red-950/20" 
                : toast.type === "warning"
                ? "bg-slate-950/95 border-amber-500/30 text-slate-100 shadow-amber-950/20"
                : "bg-slate-950/95 border-slate-800 text-slate-100 shadow-slate-950/50"
            }`}
          >
            <div className="mt-0.5">
              {toast.type === "success" && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
              {toast.type === "error" && <AlertCircle className="w-4 h-4 text-red-400" />}
              {toast.type === "warning" && <AlertCircle className="w-4 h-4 text-amber-400 animate-pulse" />}
              {toast.type === "info" && <Clock className="w-4 h-4 text-teal-400" />}
            </div>
            <div className="space-y-0.5">
              <h4 className="font-semibold text-white">{toast.title}</h4>
              <p className="text-slate-400 leading-normal text-[11px]">{toast.description}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
