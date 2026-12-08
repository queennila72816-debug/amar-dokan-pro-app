import React, { useState, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { getBusinessDisplayName } from '../../config/appIdentity';
import { Product, ProductVariant, BusinessType } from '../../types';
import { useTranslation } from '../../i18n';
import {
  Package,
  Plus,
  Barcode,
  Edit2,
  Trash2,
  X,
  AlertTriangle,
  RotateCcw,
  Check,
  FolderPlus,
  Archive,
  ChevronDown,
  ChevronUp,
  Printer,
  Sparkles,
  Eye,
  Camera,
  Bluetooth,
} from 'lucide-react';
import { VariantMatrixGenerator } from './VariantMatrixGenerator';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import { PageHeader, ActionButton, FilterBar, FilterSelect, SearchInput } from '../ui';
import { ProductThumbnail } from '../common/ProductThumbnail';
import { ColorImageWorkspace } from '../catalog/ColorImageWorkspace';
import {
  getColorUploadCoverage,
  inferColorHex,
  resolveProductColors,
  resolveProductImage,
} from '../../utils/productImageResolver';
import { BarcodeSvg } from '../barcodes/BarcodeSvg';
import { QrCodeSvg } from '../barcodes/QrCodeSvg';
import {
  BarcodeFormat,
  buildProductQrPayload,
  generateUniqueCode128Barcode,
  generateUniqueEan13Barcode,
  isValidEAN13,
  validateBarcodeValue,
} from '../../utils/barcodeGenerator';
import { collectUsedBarcodes, isBarcodeDuplicate } from '../../utils/scannerLookup';
import { speakVoiceEvent } from '../../utils/voiceAssistant';
import {
  getPrinterSettings,
  getShopLogo,
  previewProductLabel,
  printProductLabel,
  PrintPreviewPayload,
} from '../../utils/printEngine';
import { PrintPreviewModal } from '../printing/PrintPreviewModal';
import { BluetoothLabelPrintModal } from '../printing/BluetoothLabelPrintModal';
import { ThermalLabelPrintItem } from '../../utils/thermalCommandBuilder';
import { LabelCodeFormat, LabelConfig, LabelTemplateId } from '../../types';

interface ProductsViewProps {
  isAddModalOpen?: boolean;
  onCloseAddModal?: () => void;
  onOpenCatalogForProduct?: (productId: string) => void;
}

export const ProductsView: React.FC<ProductsViewProps> = ({
  isAddModalOpen: propIsAddModalOpen,
  onCloseAddModal: propOnCloseAddModal,
  onOpenCatalogForProduct,
}) => {
  const {
    products,
    categories,
    addCategory,
    addProduct,
    updateProduct,
    deleteProduct,
    isAdmin,
    settings,
    hasPermission,
    pendingNewProductBarcode,
    setPendingNewProductBarcode,
    pendingEditProductId,
    setPendingEditProductId,
  } = useApp();
  const feedback = useActionFeedback();
  const { bi, formatMoney, formatNum } = useTranslation();
  const canCreateProduct = hasPermission('product_management', 'create');
  const canEditProduct = hasPermission('product_management', 'edit');
  const canDeleteProduct = hasPermission('product_management', 'delete') || isAdmin;
  const canPrintBarcode = hasPermission('barcode_label_printing', 'print');

  // Filter States
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [stockFilter, setStockFilter] = useState<'all' | 'normal' | 'low' | 'out'>('all');
  const [statusFilter, setStatusFilter] = useState<'active' | 'inactive' | 'all'>('active');
  const [expandedProductIds, setExpandedProductIds] = useState<Record<string, boolean>>({});

  const toggleExpandVariants = (id: string) => {
    setExpandedProductIds(prev => ({ ...prev, [id]: !prev[id] }));
  };

  // Modal States
  const [isModalOpen, setIsModalOpen] = useState(propIsAddModalOpen || false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [photoManagerProductId, setPhotoManagerProductId] = useState<string | null>(null);
  const [barcodeModalProduct, setBarcodeModalProduct] = useState<Product | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string>('base');
  const [labelCopies, setLabelCopies] = useState<number>(1);
  const [labelTemplate, setLabelTemplate] = useState<LabelTemplateId>(() => getPrinterSettings(settings).labelTemplate || '40x30');
  const [labelFormat, setLabelFormat] = useState<LabelCodeFormat>('CODE128');
  const [isPrintingLabel, setIsPrintingLabel] = useState(false);
  const [labelPrintError, setLabelPrintError] = useState<string | null>(null);
  const [labelPreviewPayload, setLabelPreviewPayload] = useState<PrintPreviewPayload | null>(null);
  const [bluetoothLabelPayload, setBluetoothLabelPayload] = useState<{
    items: ThermalLabelPrintItem[];
    config: LabelConfig;
  } | null>(null);
  const [showNewCatInput, setShowNewCatInput] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [isSubmittingProduct, setIsSubmittingProduct] = useState(false);
  const [barcodeStandard, setBarcodeStandard] = useState<BarcodeFormat>('EAN13');
  const [formError, setFormError] = useState<string | null>(null);

  // Sync prop changes
  React.useEffect(() => {
    if (propIsAddModalOpen === true) {
      handleOpenAdd();
    } else if (propIsAddModalOpen === false) {
      setIsModalOpen(false);
    }
  }, [propIsAddModalOpen]);

  // Consume Scanner -> Add New Product with Scanned Barcode handoff
  React.useEffect(() => {
    if (!pendingNewProductBarcode) return;
    const prefill = pendingNewProductBarcode;
    setPendingNewProductBarcode(null);
    if (canCreateProduct) {
      handleOpenAdd(prefill);
    }
  }, [pendingNewProductBarcode, canCreateProduct, setPendingNewProductBarcode]);

  // Consume Scanner -> Open Product handoff
  React.useEffect(() => {
    if (!pendingEditProductId) return;
    const target = products.find(p => p.id === pendingEditProductId);
    setPendingEditProductId(null);
    if (!target) return;
    if (canEditProduct) {
      handleOpenEdit(target);
    } else if (canPrintBarcode) {
      setBarcodeModalProduct(target);
      setSelectedVariantId(
        target.hasVariants && target.variants && target.variants.length > 0
          ? target.variants[0].id
          : 'base'
      );
      setLabelCopies(1);
      setLabelPrintError(null);
    }
  }, [pendingEditProductId, products, canEditProduct, canPrintBarcode, setPendingEditProductId]);

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingProduct(null);
    setShowNewCatInput(false);
    setFormError(null);
    if (propOnCloseAddModal) propOnCloseAddModal();
  };

  // Form State
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [barcode, setBarcode] = useState('');
  const [category, setCategory] = useState('Clothing');
  const [subcategory, setSubcategory] = useState('');
  const [brand, setBrand] = useState('');
  const [description, setDescription] = useState('');
  const [purchasePrice, setPurchasePrice] = useState<number | ''>('');
  const [salePrice, setSalePrice] = useState<number | ''>('');
  const [wholesalePrice, setWholesalePrice] = useState<number | ''>('');
  const [minSalePrice, setMinSalePrice] = useState<number | ''>('');
  const [currentStock, setCurrentStock] = useState<number | ''>('');
  const [minStockAlert, setMinStockAlert] = useState<number | ''>(5);
  const [unit, setUnit] = useState('pcs');
  const [businessType, setBusinessType] = useState<BusinessType>(settings.businessType || 'clothing');

  // Clothing Variants
  const [hasVariants, setHasVariants] = useState(false);
  const [variants, setVariants] = useState<ProductVariant[]>([]);

  // Electronics fields
  const [model, setModel] = useState('');
  const [warrantyPeriod, setWarrantyPeriod] = useState('');

  // Grocery fields
  const [expiryDate, setExpiryDate] = useState('');
  const [batchNumber, setBatchNumber] = useState('');

  // Open Add Modal (optional prefilled barcode from Scanner Not Found flow)
  const handleOpenAdd = (prefillBarcode?: string) => {
    setEditingProduct(null);
    setFormError(null);
    setName('');
    const randomCode = `PRD-${Math.floor(100 + Math.random() * 900)}`;
    setCode(randomCode);
    const usedBarcodes = collectUsedBarcodes(products);
    if (prefillBarcode && prefillBarcode.trim()) {
      const cleanPrefill = prefillBarcode.trim();
      setBarcode(cleanPrefill);
      setBarcodeStandard(isValidEAN13(cleanPrefill) ? 'EAN13' : 'CODE128');
    } else {
      setBarcode(generateUniqueEan13Barcode(usedBarcodes, '894'));
      setBarcodeStandard('EAN13');
    }
    const defaultCat = categories.length > 0 ? categories[0].name : 'General';
    setCategory(defaultCat);
    setSubcategory('');
    setBrand('');
    setDescription('');
    setPurchasePrice('');
    setSalePrice('');
    setWholesalePrice('');
    setMinSalePrice('');
    setCurrentStock(10);
    setMinStockAlert(5);
    setUnit(settings.businessType === 'grocery' ? 'kg' : 'pcs');
    setBusinessType(settings.businessType || 'clothing');
    setHasVariants(false);
    setVariants([]);
    setModel('');
    setWarrantyPeriod('');
    setExpiryDate('');
    setBatchNumber('');
    setNewCatName('');
    setShowNewCatInput(false);
    setIsModalOpen(true);
  };

  // Open Edit Modal (preserves existing barcode cleanly)
  const handleOpenEdit = (p: Product) => {
    setEditingProduct(p);
    setFormError(null);
    setName(p.name || '');
    setCode(p.code || '');
    setBarcode(p.barcode || '');
    setBarcodeStandard(isValidEAN13(p.barcode || '') ? 'EAN13' : 'CODE128');
    setCategory(p.category || (categories.length > 0 ? categories[0].name : 'General'));
    setSubcategory(p.subcategory || '');
    setBrand(p.brand || '');
    setDescription(p.description || '');
    setPurchasePrice(p.purchasePrice);
    setSalePrice(p.salePrice);
    setWholesalePrice(p.wholesalePrice ?? '');
    setMinSalePrice(p.minSalePrice ?? '');
    setCurrentStock(p.currentStock);
    setMinStockAlert(p.minStockAlert || 5);
    setUnit(p.unit || 'pcs');
    setBusinessType(p.businessType || 'clothing');
    setHasVariants(!!p.hasVariants);
    setVariants(Array.isArray(p.variants) ? p.variants.map(v => ({ ...v })) : []);
    setModel(p.model || '');
    setWarrantyPeriod(p.warrantyPeriod || '');
    setExpiryDate(p.expiryDate || '');
    setBatchNumber(p.batchNumber || '');
    setNewCatName('');
    setShowNewCatInput(false);
    setIsModalOpen(true);
  };

  const handleGenerateUniqueBarcode = (targetFormat?: BarcodeFormat) => {
    const fmt = targetFormat || barcodeStandard;
    const used = collectUsedBarcodes(products, { productId: editingProduct?.id });
    variants.forEach(v => {
      if (v.barcode) used.add(v.barcode.trim().toLowerCase());
    });
    if (fmt === 'EAN13') {
      setBarcode(generateUniqueEan13Barcode(used, '894'));
    } else {
      setBarcode(generateUniqueCode128Barcode(code || name || 'PTV', used));
    }
    setFormError(null);
  };

  // Quick Add Category from form
  const handleCreateCategory = async () => {
    const trimmed = newCatName.trim();
    if (!trimmed) {
      setFormError(bi('Please enter a category name.', 'অনুগ্রহ করে ক্যাটাগরির নাম লিখুন।'));
      return;
    }
    try {
      const cat = await addCategory({ name: trimmed });
      setCategory(cat.name);
      setNewCatName('');
      setShowNewCatInput(false);
      setFormError(null);
    } catch (err: any) {
      setFormError(bi(`Failed to create category: ${err.message || 'Database error'}`, `ক্যাটাগরি তৈরি ব্যর্থ হয়েছে: ${err.message || 'ডেটাবেজ ত্রুটি'}`));
    }
  };

  // Submit Product
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingProduct) return;
    setFormError(null);

    const cleanName = name.trim();
    const finalCode = code.trim() || `PRD-${Date.now().toString().slice(-4)}`;
    const rawBarcodeInput = barcode.trim();
    const usedCodesForFallback = collectUsedBarcodes(products, { productId: editingProduct?.id });
    const rawOrGeneratedBarcode =
      rawBarcodeInput || generateUniqueEan13Barcode(usedCodesForFallback, '894');

    const validation = validateBarcodeValue(rawOrGeneratedBarcode, barcodeStandard);
    if (!validation.valid) {
      setFormError(validation.error || bi('Invalid barcode format.', 'বারকোডের ফরম্যাট সঠিক নয়।'));
      return;
    }
    const finalBarcode = validation.normalized;
    if (finalBarcode !== barcode) {
      setBarcode(finalBarcode);
    }

    const parsedPurchase = Number(purchasePrice);
    const parsedSale = Number(salePrice);
    const parsedMinStock = minStockAlert === '' ? 5 : Number(minStockAlert);

    if (!cleanName || purchasePrice === '' || salePrice === '' || Number.isNaN(parsedPurchase) || Number.isNaN(parsedSale)) {
      setFormError(bi('Name, purchase price, and sale price are required!', 'পণ্যের নাম, ক্রয়মূল্য এবং বিক্রয়মূল্য আবশ্যক!'));
      return;
    }

    if (
      parsedSale < 0 ||
      parsedPurchase < 0 ||
      (wholesalePrice !== '' && Number(wholesalePrice) < 0) ||
      (minSalePrice !== '' && Number(minSalePrice) < 0)
    ) {
      setFormError(bi('Prices cannot be negative!', 'মূল্য ঋণাত্মক হতে পারবে না!'));
      return;
    }

    if (!hasVariants && Number(currentStock || 0) < 0) {
      setFormError(bi('Stock quantity cannot be negative!', 'স্টকের পরিমাণ ঋণাত্মক হতে পারবে না!'));
      return;
    }

    if (!Number.isFinite(parsedMinStock) || parsedMinStock < 1) {
      setFormError(bi('Low stock alert threshold must be at least 1.', 'লো স্টক সতর্কতার সীমা কমপক্ষে ১ হতে হবে।'));
      return;
    }

    if (hasVariants && variants.length === 0) {
      setFormError(bi('Please add at least one Size/Color variant or disable Variants.', 'কমপক্ষে একটি সাইজ/রঙ ভ্যারিয়েন্ট যোগ করুন অথবা ভ্যারিয়েন্ট বন্ধ করুন।'));
      return;
    }

    // Duplicate SKU check
    const isSkuTaken = products.some(
      p => p.id !== editingProduct?.id && (p.code || '').trim().toLowerCase() === finalCode.toLowerCase()
    );
    if (isSkuTaken) {
      setFormError(bi(`SKU '${finalCode}' is already taken!`, `SKU '${finalCode}' ইতিমধ্যেই ব্যবহৃত হয়েছে!`));
      return;
    }

    // Duplicate Barcode check across BOTH products and product_variants
    const dupCheck = isBarcodeDuplicate(finalBarcode, products, { productId: editingProduct?.id });
    if (dupCheck.duplicate) {
      setFormError(
        bi(
          `Barcode '${finalBarcode}' is already assigned to ${dupCheck.conflictLabel || 'another item'}.`,
          `বারকোড '${finalBarcode}' ইতিমধ্যেই '${dupCheck.conflictLabel || 'অন্য পণ্যে'}' ব্যবহৃত হয়েছে।`
        )
      );
      return;
    }

    let sanitizedVariants: ProductVariant[] = [];
    if (hasVariants) {
      const seenSkus = new Set<string>();
      const seenBarcodes = new Set<string>([finalBarcode.toLowerCase()]);
      for (let idx = 0; idx < variants.length; idx++) {
        const v = variants[idx];
        const cleanSku = (v.sku || '').trim() || `${finalCode}-V${idx + 1}`;
        const lowerSku = cleanSku.toLowerCase();
        if (seenSkus.has(lowerSku)) {
          setFormError(bi(`Duplicate variant SKU '${cleanSku}'. Each variant must have a unique SKU.`, `ডুপ্লিকেট ভ্যারিয়েন্ট SKU '${cleanSku}'। প্রতিটি ভ্যারিয়েন্টের আলাদা SKU থাকতে হবে।`));
          return;
        }
        seenSkus.add(lowerSku);

        const cleanVariantBarcode = v.barcode?.trim() || undefined;
        if (cleanVariantBarcode) {
          const lowerVarBarcode = cleanVariantBarcode.toLowerCase();
          if (seenBarcodes.has(lowerVarBarcode)) {
            setFormError(
              bi(
                `Duplicate barcode '${cleanVariantBarcode}' on variant '${cleanSku}'. Each barcode must be unique.`,
                `'${cleanSku}' ভ্যারিয়েন্টে ডুপ্লিকেট বারকোড '${cleanVariantBarcode}'। প্রতিটি বারকোড আলাদা হতে হবে।`
              )
            );
            return;
          }
          const dbVarDup = isBarcodeDuplicate(cleanVariantBarcode, products, {
            productId: editingProduct?.id,
            variantId: v.id,
          });
          if (dbVarDup.duplicate) {
            setFormError(
              bi(
                `Variant barcode '${cleanVariantBarcode}' is already used by ${dbVarDup.conflictLabel}.`,
                `ভ্যারিয়েন্ট বারকোড '${cleanVariantBarcode}' ইতিমধ্যেই '${dbVarDup.conflictLabel}'-এ ব্যবহৃত হচ্ছে।`
              )
            );
            return;
          }
          seenBarcodes.add(lowerVarBarcode);
        }

        sanitizedVariants.push({
          ...v,
          color: v.color?.trim() || undefined,
          size: v.size?.trim() || undefined,
          sku: cleanSku,
          barcode: cleanVariantBarcode,
          stock: Math.max(0, Number(v.stock) || 0),
          purchasePrice:
            v.purchasePrice !== undefined && v.purchasePrice !== null && !Number.isNaN(Number(v.purchasePrice))
              ? Math.max(0, Number(v.purchasePrice))
              : undefined,
          salePrice:
            v.salePrice !== undefined && v.salePrice !== null && !Number.isNaN(Number(v.salePrice))
              ? Math.max(0, Number(v.salePrice))
              : undefined,
        });
      }
    }

    const calculatedStock = hasVariants
      ? sanitizedVariants.reduce((sum, v) => sum + v.stock, 0)
      : Math.max(0, Number(currentStock) || 0);

    setIsSubmittingProduct(true);
    const toastId = editingProduct ? `product_update_${editingProduct.id}` : 'product_create';
    feedback.showLoading(
      editingProduct ? bi('Updating product...', 'পণ্য আপডেট হচ্ছে...') : bi('Adding product...', 'পণ্য যোগ হচ্ছে...'),
      cleanName,
      toastId
    );
    try {
      let finalCategory = (category || '').trim() || 'General';
      if (showNewCatInput && newCatName.trim()) {
        const createdCat = await addCategory({ name: newCatName.trim() });
        finalCategory = createdCat.name;
        setCategory(createdCat.name);
        setNewCatName('');
        setShowNewCatInput(false);
      }

      const productPayload = {
        name: cleanName,
        code: finalCode,
        barcode: finalBarcode,
        category: finalCategory,
        subcategory: subcategory.trim() || undefined,
        brand: brand.trim() || undefined,
        description: description.trim() || undefined,
        purchasePrice: parsedPurchase,
        salePrice: parsedSale,
        wholesalePrice: wholesalePrice !== '' ? Number(wholesalePrice) : undefined,
        minSalePrice: minSalePrice !== '' ? Number(minSalePrice) : undefined,
        currentStock: calculatedStock,
        minStockAlert: parsedMinStock,
        unit,
        businessType,
        hasVariants,
        variants: hasVariants ? sanitizedVariants : [],
        model: model.trim() || undefined,
        warrantyPeriod: warrantyPeriod.trim() || undefined,
        expiryDate: expiryDate || undefined,
        batchNumber: batchNumber.trim() || undefined,
        isActive: editingProduct ? editingProduct.isActive !== false : true,
      };

      if (editingProduct) {
        await updateProduct(editingProduct.id, productPayload);
        if (calculatedStock !== editingProduct.currentStock) {
          speakVoiceEvent('stock_updated');
        }
        feedback.showSuccess(
          bi('Product Updated', 'পণ্য আপডেট হয়েছে'),
          bi(`${cleanName} saved cleanly.`, `${cleanName} সফলভাবে সংরক্ষণ করা হয়েছে।`),
          toastId
        );
      } else {
        await addProduct(productPayload);
        if (calculatedStock > 0) {
          speakVoiceEvent('stock_updated');
        }
        feedback.showSuccess(
          bi('Product Added!', 'পণ্য যোগ হয়েছে!'),
          bi(`${cleanName} added to catalog.`, `${cleanName} ক্যাটালগে যোগ করা হয়েছে।`),
          toastId
        );
      }
      closeModal();
    } catch (err: any) {
      const msg = err?.message || bi('Database error', 'ডেটাবেজ ত্রুটি');
      setFormError(bi(`Product save failed: ${msg}`, `পণ্য সংরক্ষণ ব্যর্থ হয়েছে: ${msg}`));
      feedback.showError(bi('Product save failed', 'পণ্য সংরক্ষণ ব্যর্থ হয়েছে'), msg, { id: toastId });
    } finally {
      setIsSubmittingProduct(false);
    }
  };

  // Variant helper
  const addVariantRow = () => {
    setVariants(prev => [
      ...prev,
      {
        id: `v-${Date.now()}-${prev.length + 1}`,
        color: '',
        size: '',
        sku: `${code}-${prev.length + 1}`,
        stock: 5,
      },
    ]);
  };

  const removeVariantRow = (idx: number) => {
    setVariants(prev => prev.filter((_, i) => i !== idx));
  };

  // Combined Category List
  const categoriesList = useMemo(() => {
    const map = new Map<string, string>();
    const addName = (raw?: string) => {
      const clean = (raw || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (!map.has(key)) map.set(key, clean);
    };
    categories.forEach(c => addName(c.name));
    products.forEach(p => addName(p.category));
    addName(category);
    if (map.size === 0) map.set('general', 'General');
    return Array.from(map.values());
  }, [categories, products, category]);

  const activeProductsCount = useMemo(
    () => products.filter(p => p.isActive !== false).length,
    [products]
  );

  // Filter products
  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter(p => {
      // Status filter (active, inactive, all)
      if (statusFilter === 'active' && p.isActive === false) return false;
      if (statusFilter === 'inactive' && p.isActive !== false) return false;

      const matchesSearch =
        !q ||
        (p.name || '').toLowerCase().includes(q) ||
        (p.code || '').toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.brand || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q) ||
        (p.subcategory || '').toLowerCase().includes(q) ||
        (p.model || '').toLowerCase().includes(q) ||
        (p.batchNumber || '').toLowerCase().includes(q) ||
        (Array.isArray(p.variants) &&
          p.variants.some(
            v =>
              (v.sku || '').toLowerCase().includes(q) ||
              (v.barcode || '').toLowerCase().includes(q) ||
              (v.color || '').toLowerCase().includes(q) ||
              (v.size || '').toLowerCase().includes(q)
          ));

      const matchesCat =
        selectedCategory === 'all' ||
        (p.category || '').trim().toLowerCase() === selectedCategory.trim().toLowerCase();

      let matchesStock = true;
      if (stockFilter === 'low') matchesStock = p.currentStock > 0 && p.currentStock <= p.minStockAlert;
      else if (stockFilter === 'out') matchesStock = p.currentStock <= 0;
      else if (stockFilter === 'normal') matchesStock = p.currentStock > p.minStockAlert;

      return matchesSearch && matchesCat && matchesStock;
    });
  }, [products, searchQuery, selectedCategory, stockFilter, statusFilter]);

  return (
    <div className="space-y-4">
      <PageHeader
        moduleId="products"
        breadcrumbs={[
          { label: bi('Overview', 'ওভারভিউ') },
          { label: bi('Products', 'পণ্যসমূহ') },
        ]}
        title={bi('Product Catalog & Inventory', 'পণ্য ক্যাটালগ ও ইনভেন্টরি')}
        subtitle={bi(
          `${formatNum(activeProductsCount)} active · ${formatNum(products.length)} total products · Instantly available for POS sales & stock`,
          `${formatNum(activeProductsCount)}টি সক্রিয় · মোট ${formatNum(products.length)}টি পণ্য · POS বিক্রয় ও স্টকের জন্য তাৎক্ষণিক প্রস্তুত`
        )}
        actions={
          canCreateProduct ? (
            <ActionButton
              variant="primary"
              onClick={() => handleOpenAdd()}
              icon={<Plus className="w-4 h-4" />}
            >
              {bi('Add New Product', 'নতুন পণ্য যোগ করুন')}
            </ActionButton>
          ) : undefined
        }
      />

      <FilterBar>
        <SearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder={bi('Search by product name, code, barcode...', 'পণ্যের নাম, কোড বা বারকোড দিয়ে খুঁজুন...')}
          containerClassName="w-full sm:w-auto"
        />

        <FilterSelect
          aria-label={bi('Filter by category', 'ক্যাটাগরি অনুযায়ী ফিল্টার')}
          value={selectedCategory}
          onChange={setSelectedCategory}
          className="w-full sm:w-auto"
          options={[
            { value: 'all', label: bi('All Categories', 'সকল ক্যাটাগরি') },
            ...categoriesList.map(c => ({ value: c, label: c })),
          ]}
        />

        <FilterSelect
          aria-label={bi('Filter by stock status', 'স্টক অবস্থা অনুযায়ী ফিল্টার')}
          value={stockFilter}
          onChange={(val) => setStockFilter(val as any)}
          className="w-full sm:w-auto"
          options={[
            { value: 'all', label: bi('All Stock', 'সকল স্টক') },
            { value: 'normal', label: bi('Normal Stock', 'স্বাভাবিক স্টক') },
            { value: 'low', label: bi('Low Stock', 'কম স্টক') },
            { value: 'out', label: bi('Out of Stock', 'স্টক শেষ') },
          ]}
        />

        <FilterSelect
          aria-label={bi('Status', 'অবস্থা')}
          value={statusFilter}
          onChange={(val) => setStatusFilter(val as any)}
          className="w-full sm:w-auto"
          options={[
            { value: 'active', label: bi('Active Products', 'সক্রিয় পণ্য') },
            { value: 'inactive', label: bi('Archived / Inactive', 'আর্কাইভ / নিষ্ক্রিয়') },
            { value: 'all', label: bi('All', 'সকল') },
          ]}
        />
      </FilterBar>

      {/* Product List: Mobile Cards (0-767px) + Tablet/Desktop Table (768px+) */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {/* Mobile Card View */}
        <div className="md:hidden divide-y divide-slate-100">
          {filteredProducts.map(product => {
            const isOutOfStock = product.currentStock <= 0;
            const isLowStock = product.currentStock > 0 && product.currentStock <= product.minStockAlert;
            const margin = product.salePrice > 0
              ? Math.round(((product.salePrice - product.purchasePrice) / product.salePrice) * 100)
              : 0;
            return (
              <div
                key={`mob-${product.id}`}
                className={`p-3.5 space-y-2.5 text-xs ${product.isActive === false ? 'bg-slate-50/70 opacity-65' : ''}`}
              >
                <div className="flex items-start gap-2.5">
                  <ProductThumbnail
                    src={resolveProductImage(product)}
                    alt={product.name}
                    size="sm"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="font-bold text-slate-900 leading-snug">{product.name}</h4>
                        <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                          {product.code} · {product.category}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 inline-flex items-center gap-1 font-mono-num font-bold text-[11px] px-2 py-0.5 rounded-md ${
                          isOutOfStock
                            ? 'bg-rose-50 text-rose-700'
                            : isLowStock
                            ? 'bg-amber-50 text-amber-700'
                            : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {formatNum(product.currentStock)} {product.unit}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100">
                  <div>
                    <span className="block text-[10px] text-slate-500">{bi('Cost', 'ক্রয়মূল্য')}</span>
                    <span className="font-mono-num font-semibold text-slate-700">
                      {formatMoney(product.purchasePrice)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-500">{bi('Sale Price', 'বিক্রয়মূল্য')}</span>
                    <span className="font-mono-num font-bold text-slate-900">
                      {formatMoney(product.salePrice)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="block text-[10px] text-slate-500">{bi('Margin', 'লাভের হার')}</span>
                    <span className="font-mono-num font-semibold text-emerald-700">{formatNum(margin)}%</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                  {product.hasVariants && product.variants && product.variants.length > 0 && (
                    <button
                      type="button"
                      onClick={() => toggleExpandVariants(product.id)}
                      className="mr-auto min-h-[38px] px-2.5 rounded-lg bg-purple-50 text-purple-700 border border-purple-200 font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>{bi(`${formatNum(product.variants.length)} Variants`, `${formatNum(product.variants.length)}টি ভ্যারিয়েন্ট`)}</span>
                      {expandedProductIds[product.id] ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>
                  )}
                  {canEditProduct && (
                    <button
                      type="button"
                      onClick={() => setPhotoManagerProductId(product.id)}
                      className="min-w-[38px] min-h-[38px] px-2.5 inline-flex items-center justify-center rounded-lg bg-teal-50 text-teal-700 border border-teal-200 cursor-pointer"
                      aria-label={bi(`Manage color photos for ${product.name}`, `${product.name}-এর রঙের ছবি পরিচালনা`)}
                    >
                      <Camera className="w-4 h-4" />
                    </button>
                  )}
                  {canPrintBarcode && (
                    <button
                      type="button"
                      onClick={() => {
                        setBarcodeModalProduct(product);
                        setSelectedVariantId(
                          product.hasVariants && product.variants && product.variants.length > 0
                            ? product.variants[0].id
                            : 'base'
                        );
                        setLabelCopies(1);
                        setLabelTemplate(getPrinterSettings(settings).labelTemplate || '40x30');
                        setLabelPrintError(null);
                      }}
                      className="min-w-[38px] min-h-[38px] px-2.5 inline-flex items-center justify-center rounded-lg bg-slate-100 text-slate-700 border border-slate-200 cursor-pointer"
                      aria-label={bi(`Barcode & label for ${product.name}`, `${product.name}-এর বারকোড ও লেবেল`)}
                    >
                      <Barcode className="w-4 h-4" />
                    </button>
                  )}
                  {canEditProduct && (
                    <button
                      type="button"
                      onClick={() => handleOpenEdit(product)}
                      className="min-h-[38px] px-3 inline-flex items-center gap-1 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 font-semibold cursor-pointer"
                      aria-label={bi(`Edit ${product.name}`, `${product.name} সম্পাদনা`)}
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      <span>{bi('Edit', 'সম্পাদনা')}</span>
                    </button>
                  )}
                  {canDeleteProduct && product.isActive !== false && (
                    <button
                      type="button"
                      onClick={() => {
                        if (confirm(bi(
                          `Archive '${product.name}'? (You can reactivate or permanently delete it from Archived filter)`,
                          `'${product.name}' আর্কাইভ করবেন? (আর্কাইভ ফিল্টার থেকে পুনরায় সক্রিয় বা স্থায়ীভাবে মুছতে পারবেন)`
                        ))) {
                          void feedback.runAction({
                            actionKey: `archive_product_${product.id}`,
                            loadingTitle: bi('Archiving product...', 'পণ্য আর্কাইভ হচ্ছে...'),
                            successTitle: bi('Product Archived', 'পণ্য আর্কাইভ হয়েছে'),
                            successMessage: bi(`${product.name} moved to Archived`, `${product.name} আর্কাইভে সরানো হয়েছে`),
                            errorTitle: bi('Failed to archive product', 'পণ্য আর্কাইভ করতে ব্যর্থ'),
                            fn: () => deleteProduct(product.id),
                          });
                        }
                      }}
                      className="min-w-[38px] min-h-[38px] px-2.5 inline-flex items-center justify-center rounded-lg bg-rose-50 text-rose-600 border border-rose-200 cursor-pointer"
                      aria-label={bi(`Archive ${product.name}`, `${product.name} আর্কাইভ`)}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {product.hasVariants && product.variants && expandedProductIds[product.id] && (
                  <div className="pt-2 border-t border-purple-100 grid grid-cols-2 gap-1.5">
                    {product.variants.map(v => (
                      <div key={v.id} className="p-2 rounded-lg bg-purple-50/50 border border-purple-200 text-[11px]">
                        <div className="font-bold text-slate-900 truncate">{v.color || bi('Standard', 'স্ট্যান্ডার্ড')} · {v.size || bi('Free', 'ফ্রি')}</div>
                        <div className="flex justify-between mt-1 font-mono">
                          <span>{formatMoney(v.salePrice !== undefined ? v.salePrice : product.salePrice)}</span>
                          <span className="font-bold">{formatNum(v.stock)} {product.unit || bi('pcs', 'পিস')}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {filteredProducts.length === 0 && (
            <div className="py-10 text-center text-slate-400 text-xs">
              {bi('No products found.', 'কোনো পণ্য পাওয়া যায়নি।')}
            </div>
          )}
        </div>

        {/* Tablet & Desktop Table View */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">{bi('Product Info', 'পণ্যের তথ্য')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Code / Barcode', 'কোড / বারকোড')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Category', 'ক্যাটাগরি')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Cost', 'ক্রয়মূল্য')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Price', 'মূল্য')}</th>
                <th className="px-4 py-3 font-semibold text-center">{bi('Stock', 'স্টক')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Actions', 'অ্যাকশন')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredProducts.map(product => {
                const isOutOfStock = product.currentStock <= 0;
                const isLowStock = product.currentStock > 0 && product.currentStock <= product.minStockAlert;
                const margin = product.salePrice > 0
                  ? Math.round(((product.salePrice - product.purchasePrice) / product.salePrice) * 100)
                  : 0;

                return (
                  <React.Fragment key={product.id}>
                    <tr
                      className={`transition-colors ${product.isActive === false ? 'bg-slate-50/60 opacity-60' : 'hover:bg-slate-50/80'}`}
                    >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        {product.hasVariants && product.variants && product.variants.length > 0 && (
                          <button
                            type="button"
                            onClick={() => toggleExpandVariants(product.id)}
                            className="p-1 hover:bg-slate-200 rounded text-slate-500 cursor-pointer shrink-0"
                            title={bi('Expand variant breakdown', 'ভ্যারিয়েন্ট বিস্তারিত দেখুন')}
                          >
                            {expandedProductIds[product.id] ? (
                              <ChevronUp className="w-3.5 h-3.5 text-purple-600" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                        <ProductThumbnail
                          src={resolveProductImage(product)}
                          alt={product.name}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-slate-900 leading-tight">
                              {product.name}
                            </span>
                            {product.isActive === false && (
                              <span className="text-[10px] bg-slate-200 text-slate-700 px-1 py-0.2 rounded font-medium">
                                {bi('Archived', 'আর্কাইভ')}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-2 mt-0.5">
                            {product.brand && <span>{bi('Brand:', 'ব্র্যান্ড:')} {product.brand}</span>}
                            {product.hasVariants && (
                              <span
                                onClick={() => toggleExpandVariants(product.id)}
                                className="text-purple-700 bg-purple-50 hover:bg-purple-100 border border-purple-200 px-1.5 py-0.2 rounded font-medium text-[10px] cursor-pointer flex items-center gap-1"
                              >
                                <span>{bi(`${formatNum(product.variants?.length || 0)} Variants`, `${formatNum(product.variants?.length || 0)}টি ভ্যারিয়েন্ট`)}</span>
                                {expandedProductIds[product.id] ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                              </span>
                            )}
                            {(() => {
                              const colors = resolveProductColors(product);
                              const cov = getColorUploadCoverage(product);
                              if (colors.length === 0 && cov.totalImages === 0) return null;
                              return (
                                <span className="inline-flex items-center gap-1 text-[10px] text-teal-700 font-medium">
                                  {colors.slice(0, 4).map(c => (
                                    <span
                                      key={c.id}
                                      title={c.colorName}
                                      className="w-2.5 h-2.5 rounded-full border border-slate-300"
                                      style={{ backgroundColor: c.colorHex }}
                                    />
                                  ))}
                                  <span>{bi(`${formatNum(cov.totalImages)} photo${cov.totalImages === 1 ? '' : 's'}`, `${formatNum(cov.totalImages)}টি ছবি`)}</span>
                                </span>
                              );
                            })()}
                            {product.model && <span>{bi('Model:', 'মডেল:')} {product.model}</span>}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="px-4 py-3 font-mono">
                      <span className="font-medium text-slate-800 block">{product.code}</span>
                      <span className="text-[10px] text-slate-600 block">{product.barcode}</span>
                    </td>

                    <td className="px-4 py-3 text-slate-700">
                      <span>{product.category}</span>
                      {product.subcategory && (
                        <span className="text-[10px] text-slate-600 block">{product.subcategory}</span>
                      )}
                    </td>

                    <td className="px-4 py-3 text-right font-mono-num text-slate-700">
                      {formatMoney(product.purchasePrice)}
                    </td>

                    <td className="px-4 py-3 text-right font-mono-num font-bold text-slate-900">
                      <div className="flex items-center justify-end gap-1">
                        <span>{formatMoney(product.salePrice)}</span>
                        {product.salePrice > 0 && product.salePrice < (product.totalUnitCost || product.purchasePrice) && (
                          <span className="text-[9px] bg-rose-100 text-rose-800 px-1 py-0.2 rounded font-bold" title={bi('Priced below break-even cost!', 'ক্রয়মূল্যের চেয়ে কম দামে নির্ধারিত!')}>
                            {bi('Loss', 'লোকসান')}
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-emerald-600 block font-normal">
                        {bi(`Margin: ${formatNum(margin)}%`, `লাভ: ${formatNum(margin)}%`)}
                      </span>
                      {product.minSalePrice && (
                        <span className="text-[9px] text-slate-500 block font-mono font-normal">
                          {bi('Floor:', 'সর্বনিম্ন:')} {formatMoney(product.minSalePrice)}
                        </span>
                      )}
                    </td>

                    <td className="px-4 py-3 text-center">
                      <span
                        className={`inline-flex items-center gap-1 font-mono-num font-bold text-xs px-2 py-0.5 rounded-md ${
                          isOutOfStock
                            ? 'bg-rose-50 text-rose-700'
                            : isLowStock
                            ? 'bg-amber-50 text-amber-700'
                            : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {isLowStock && <AlertTriangle className="w-3 h-3" />}
                        {formatNum(product.currentStock)} {product.unit}
                      </span>
                      {isOutOfStock && (
                        <span className="block text-[9px] text-rose-600 font-medium mt-0.5">
                          {bi('Out of stock', 'স্টক শেষ')}
                        </span>
                      )}
                    </td>

                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1.5">
                        {canEditProduct && (
                          <button
                            type="button"
                            onClick={() => setPhotoManagerProductId(product.id)}
                            className="p-1 text-teal-600 hover:text-teal-800 hover:bg-teal-50 active:scale-95 rounded transition-all cursor-pointer"
                            title={bi('Manage Color Photos', 'রঙের ছবি পরিচালনা')}
                            aria-label={bi(`Manage color photos for ${product.name}`, `${product.name}-এর রঙের ছবি পরিচালনা`)}
                          >
                            <Camera className="w-4 h-4" />
                          </button>
                        )}
                        {canPrintBarcode && (
                          <button
                            onClick={() => {
                              setBarcodeModalProduct(product);
                              setSelectedVariantId(
                                product.hasVariants && product.variants && product.variants.length > 0
                                  ? product.variants[0].id
                                  : 'base'
                              );
                              setLabelCopies(1);
                              setLabelTemplate(getPrinterSettings(settings).labelTemplate || '40x30');
                              setLabelPrintError(null);
                            }}
                            className="p-1 text-slate-500 hover:text-slate-800 hover:bg-slate-100 active:scale-95 rounded transition-all cursor-pointer"
                            title={bi('Barcode & Label', 'বারকোড ও লেবেল')}
                            aria-label={bi(`Barcode & label for ${product.name}`, `${product.name}-এর বারকোড ও লেবেল`)}
                          >
                            <Barcode className="w-4 h-4" />
                          </button>
                        )}
                        {canEditProduct && (
                          <button
                            onClick={() => handleOpenEdit(product)}
                            className="p-1 text-blue-600 hover:text-blue-800 hover:bg-blue-50 active:scale-95 rounded transition-all cursor-pointer"
                            title={bi('Edit Product', 'পণ্য সম্পাদনা')}
                            aria-label={bi(`Edit ${product.name}`, `${product.name} সম্পাদনা`)}
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                        )}
                        {canDeleteProduct && (
                          product.isActive === false ? (
                            <>
                              <button
                                onClick={() =>
                                  feedback.runAction({
                                    actionKey: `reactivate_product_${product.id}`,
                                    loadingTitle: bi('Reactivating product...', 'পণ্য পুনরায় সক্রিয় হচ্ছে...'),
                                    successTitle: bi('Product Reactivated', 'পণ্য সক্রিয় হয়েছে'),
                                    successMessage: bi(`${product.name} is active again`, `${product.name} আবার সক্রিয় হয়েছে`),
                                    errorTitle: bi('Failed to reactivate product', 'পণ্য সক্রিয় করতে ব্যর্থ'),
                                    fn: () => updateProduct(product.id, { isActive: true }),
                                  })
                                }
                                className="p-1 text-emerald-600 hover:text-emerald-800 hover:bg-emerald-50 active:scale-95 rounded transition-all cursor-pointer"
                                title={bi('Reactivate', 'পুনরায় সক্রিয়')}
                                aria-label={bi(`Reactivate ${product.name}`, `${product.name} পুনরায় সক্রিয়`)}
                              >
                                <RotateCcw className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => {
                                  if (confirm(bi(`Permanently delete '${product.name}'? This cannot be undone.`, `'${product.name}' স্থায়ীভাবে মুছবেন? এটি আর ফেরত আনা যাবে না।`))) {
                                    void feedback.runAction({
                                      actionKey: `perm_delete_product_${product.id}`,
                                      loadingTitle: bi('Deleting permanently...', 'স্থায়ীভাবে মুছে ফেলা হচ্ছে...'),
                                      successTitle: bi('Product Deleted', 'পণ্য মুছে ফেলা হয়েছে'),
                                      successMessage: bi(`${product.name} removed permanently`, `${product.name} স্থায়ীভাবে মুছে ফেলা হয়েছে`),
                                      errorTitle: bi('Failed to permanently delete product', 'পণ্য স্থায়ীভাবে মুছতে ব্যর্থ'),
                                      fn: () => deleteProduct(product.id, true),
                                    });
                                  }
                                }}
                                className="p-1 text-rose-500 hover:text-rose-700 hover:bg-rose-50 active:scale-95 rounded transition-all cursor-pointer"
                                title={bi('Delete Permanently', 'স্থায়ীভাবে মুছুন')}
                                aria-label={bi(`Delete ${product.name} permanently`, `${product.name} স্থায়ীভাবে মুছুন`)}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          ) : (
                            <button
                              onClick={() => {
                                if (confirm(bi(`Archive '${product.name}'? (You can reactivate or permanently delete it from Archived filter)`, `'${product.name}' আর্কাইভ করবেন? (আর্কাইভ ফিল্টার থেকে পুনরায় সক্রিয় বা স্থায়ীভাবে মুছতে পারবেন)`))) {
                                  void feedback.runAction({
                                    actionKey: `archive_product_${product.id}`,
                                    loadingTitle: bi('Archiving product...', 'পণ্য আর্কাইভ হচ্ছে...'),
                                    successTitle: bi('Product Archived', 'পণ্য আর্কাইভ হয়েছে'),
                                    successMessage: bi(`${product.name} moved to Archived`, `${product.name} আর্কাইভে সরানো হয়েছে`),
                                    errorTitle: bi('Failed to archive product', 'পণ্য আর্কাইভ করতে ব্যর্থ'),
                                    fn: () => deleteProduct(product.id),
                                  });
                                }
                              }}
                              className="p-1 text-rose-500 hover:text-rose-700 hover:bg-rose-50 active:scale-95 rounded transition-all cursor-pointer"
                              title={bi('Archive / Delete', 'আর্কাইভ / মুছুন')}
                              aria-label={bi(`Archive ${product.name}`, `${product.name} আর্কাইভ`)}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                  {product.hasVariants && product.variants && expandedProductIds[product.id] && (
                    <tr key={`${product.id}-variants`} className="bg-purple-50/40 border-b border-purple-200">
                      <td colSpan={7} className="p-3 pl-8">
                        <div className="bg-white rounded-xl border border-purple-200 p-3 shadow-xs space-y-2">
                          <div className="flex items-center justify-between text-xs font-bold text-purple-950 pb-1 border-b border-purple-100">
                            <span className="flex items-center gap-1.5">
                              <Sparkles className="w-3.5 h-3.5 text-purple-600" />
                              <span>{product.name} — {bi('Size & Color Inventory Breakdown', 'সাইজ ও রঙ ভিত্তিক স্টক বিবরণ')}</span>
                            </span>
                            <span className="font-mono text-[11px] text-purple-700">
                              {bi(
                                `Total: ${formatNum(product.currentStock)} pcs across ${formatNum(product.variants.length)} combinations`,
                                `মোট: ${formatNum(product.variants.length)}টি কম্বিনেশনে ${formatNum(product.currentStock)} পিস`
                              )}
                            </span>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2 pt-1">
                            {product.variants.map((v) => (
                              <div
                                key={v.id}
                                className="p-2 rounded-lg bg-slate-50 border border-slate-200 flex flex-col justify-between space-y-1 text-xs"
                              >
                                <div className="flex items-center gap-2">
                                  <ProductThumbnail
                                    src={resolveProductImage(product, {
                                      colorId: v.colorId,
                                      variantId: v.id,
                                      colorName: v.color,
                                    })}
                                    alt={`${product.name} ${v.color || ''}`}
                                    colorHex={v.color ? inferColorHex(v.color, v.colorHex) : undefined}
                                    colorName={v.color}
                                    size="xs"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="font-bold text-slate-900 truncate">{v.color || bi('Standard', 'স্ট্যান্ডার্ড')}</span>
                                      <span className="font-mono font-bold text-[10px] px-1.5 py-0.2 bg-purple-100 text-purple-800 rounded">
                                        {v.size || bi('Free', 'ফ্রি')}
                                      </span>
                                    </div>
                                    <div className="text-[10px] text-slate-500 font-mono truncate" title={v.sku}>
                                      {v.sku}
                                    </div>
                                  </div>
                                </div>
                                <div className="flex items-center justify-between pt-1 border-t border-slate-200 text-[11px]">
                                  <span className="font-bold text-slate-900">
                                    {formatMoney(v.salePrice !== undefined ? v.salePrice : product.salePrice)}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.2 rounded text-[10px] font-bold font-mono ${
                                      v.stock <= 0
                                        ? 'bg-rose-100 text-rose-700'
                                        : v.stock <= (v.minStockAlert || 5)
                                        ? 'bg-amber-100 text-amber-700'
                                        : 'bg-emerald-100 text-emerald-800'
                                    }`}
                                  >
                                    {formatNum(v.stock)} {product.unit || bi('pcs', 'পিস')}
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                  </React.Fragment>
                );
              })}

              {filteredProducts.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400 text-xs">
                    {bi('No products found.', 'কোনো পণ্য পাওয়া যায়নি।')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Product Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-2xl overflow-hidden my-6">
            <div className="p-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <h3 className="font-bold text-sm md:text-base text-slate-900 flex items-center gap-2">
                <Package className="w-5 h-5 text-emerald-600" />
                <span>
                  {editingProduct
                    ? bi('Edit Product', 'পণ্য সম্পাদনা')
                    : bi('Add New Product', 'নতুন পণ্য যোগ করুন')}
                </span>
              </h3>
              <button
                type="button"
                onClick={closeModal}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-md"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[75vh] overflow-y-auto text-xs">
              {/* Business Type Selector for Adaptive Fields */}
              <div className="p-3 bg-emerald-50/50 border border-emerald-200/80 rounded-xl flex items-center justify-between">
                <div>
                  <span className="font-bold text-slate-800 block">
                    {bi('Business Type Adaptive Mode', 'ব্যবসার ধরন অনুযায়ী মোড')}
                  </span>
                  <span className="text-[11px] text-slate-600">
                    {bi('Form fields adapt to your shop category', 'আপনার দোকানের ধরন অনুযায়ী ফর্মের ফিল্ড পরিবর্তিত হয়')}
                  </span>
                </div>
                <select
                  aria-label={bi('Select Business Type', 'ব্যবসার ধরন নির্বাচন')}
                  value={businessType}
                  onChange={(e) => setBusinessType(e.target.value as BusinessType)}
                  className="py-1 px-2.5 bg-white border border-emerald-300 rounded-lg text-xs font-semibold text-emerald-900 focus:outline-none"
                >
                  <option value="clothing">{bi('Clothing / Fashion', 'পোশাক / ফ্যাশন')}</option>
                  <option value="grocery">{bi('Grocery / Super Shop', 'মুদি / সুপার শপ')}</option>
                  <option value="electronics">{bi('Electronics / Mobile', 'ইলেকট্রনিক্স / মোবাইল')}</option>
                  <option value="pharmacy">{bi('Pharmacy', 'ফার্মেসি')}</option>
                  <option value="general">{bi('General Retail', 'সাধারণ খুচরা ব্যবসা')}</option>
                </select>
              </div>

              {/* Basic Details */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    {bi('Product Name *', 'পণ্যের নাম *')}
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={bi('e.g. Premium Cotton Panjabi', 'যেমন প্রিমিয়াম কটন পাঞ্জাবি')}
                    className="w-full p-2 border border-slate-200 rounded-lg focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {bi('Product Code / SKU *', 'পণ্য কোড / SKU *')}
                  </label>
                  <input
                    type="text"
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="TEST-001"
                    className="w-full p-2 border border-slate-200 rounded-lg font-mono focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-medium text-slate-700">
                      {bi('Barcode *', 'বারকোড *')}
                    </label>
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label={bi('Barcode Format', 'বারকোড ফরম্যাট')}
                        value={barcodeStandard}
                        onChange={e => setBarcodeStandard(e.target.value as BarcodeFormat)}
                        className="text-[10px] font-bold px-1.5 py-0.5 border border-slate-200 rounded bg-slate-50 text-slate-700"
                      >
                        <option value="EAN13">EAN-13</option>
                        <option value="CODE128">Code 128</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => handleGenerateUniqueBarcode()}
                        className="inline-flex items-center gap-1 text-[10px] font-bold text-[#087F8C] hover:text-[#066974] bg-[#087F8C]/10 px-2 py-0.5 rounded cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>{bi('Generate', 'তৈরি করুন')}</span>
                      </button>
                    </div>
                  </div>
                  <input
                    type="text"
                    required
                    value={barcode}
                    onChange={(e) => {
                      setBarcode(e.target.value);
                      setFormError(null);
                    }}
                    placeholder={barcodeStandard === 'EAN13' ? bi('13-digit EAN-13 barcode', '১৩-ডিজিটের EAN-13 বারকোড') : bi('Code 128 barcode', 'Code 128 বারকোড')}
                    className="w-full p-2 border border-slate-200 rounded-lg font-mono focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                  />
                  {(() => {
                    if (!barcode.trim()) return null;
                    const check = validateBarcodeValue(barcode, barcodeStandard);
                    const dup = isBarcodeDuplicate(barcode, products, { productId: editingProduct?.id });
                    if (!check.valid) {
                      return <p className="text-[10px] text-rose-600 font-medium mt-1">{check.error}</p>;
                    }
                    if (dup.duplicate) {
                      return (
                        <p className="text-[10px] text-rose-600 font-medium mt-1">
                          {bi(`Already used by ${dup.conflictLabel}`, `ইতিমধ্যেই ${dup.conflictLabel}-এ ব্যবহৃত হয়েছে`)}
                        </p>
                      );
                    }
                    return (
                      <div className="mt-2 p-2 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                        <BarcodeSvg
                          value={check.normalized}
                          width={150}
                          height={32}
                          showText={true}
                          format={barcodeStandard}
                        />
                        <div className="flex items-center gap-2 shrink-0">
                          <QrCodeSvg
                            value={buildProductQrPayload(editingProduct?.id, undefined, check.normalized)}
                            size={44}
                          />
                          {canPrintBarcode && (
                            <button
                              type="button"
                              onClick={() => {
                                const printerCfg = getPrinterSettings(settings);
                                const res = printProductLabel(
                                  [
                                    {
                                      productId: editingProduct?.id || 'draft-product',
                                      productName: name.trim() || bi('Product', 'পণ্য'),
                                      sku: code.trim() || check.normalized,
                                      barcode: check.normalized,
                                      price: Number(salePrice) || 0,
                                      copies: 1,
                                    },
                                  ],
                                  {
                                    template: printerCfg.labelTemplate || '40x30',
                                    customWidthMm: printerCfg.labelWidthMm || 40,
                                    customHeightMm: printerCfg.labelHeightMm || 30,
                                    showShopName: true,
                                    showShopLogo: Boolean(getShopLogo(settings)),
                                    showProductName: true,
                                    showVariantDetails: false,
                                    showPrice: true,
                                    showSku: true,
                                    showBarcodeNumber: true,
                                    barcodeFormat: barcodeStandard,
                                    showQrCode: false,
                                    copiesPerItem: 1,
                                  },
                                  settings
                                );
                                if (!res.opened && !res.cancelled) {
                                  setFormError(res.error || bi('Could not open barcode print dialog.', 'বারকোড প্রিন্ট ডায়ালগ খোলা যায়নি।'));
                                }
                              }}
                              title={bi('Print 1 Barcode Label', '১টি বারকোড লেবেল প্রিন্ট করুন')}
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-[10px] font-bold cursor-pointer"
                            >
                              <Printer className="w-3 h-3 text-purple-600" />
                              <span>{bi('Print', 'প্রিন্ট')}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-medium text-slate-700">
                      {bi('Category *', 'ক্যাটাগরি *')}
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowNewCatInput(prev => !prev)}
                      className="text-[11px] text-emerald-600 hover:text-emerald-700 font-medium flex items-center gap-0.5"
                    >
                      <FolderPlus className="w-3 h-3" />
                      <span>{showNewCatInput ? bi('List', 'তালিকা') : bi('+ New Cat', '+ নতুন ক্যাটাগরি')}</span>
                    </button>
                  </div>

                  {showNewCatInput ? (
                    <div className="flex gap-1">
                      <input
                        type="text"
                        value={newCatName}
                        onChange={(e) => setNewCatName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleCreateCategory();
                          }
                        }}
                        placeholder={bi('New category name...', 'নতুন ক্যাটাগরির নাম...')}
                        className="flex-1 p-2 border border-emerald-300 rounded-lg focus:outline-none text-xs"
                      />
                      <button
                        type="button"
                        onClick={handleCreateCategory}
                        className="px-2.5 py-1 bg-emerald-600 text-white rounded-lg font-bold text-xs"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <select
                      aria-label={bi('Category', 'ক্যাটাগরি')}
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="w-full p-2 border border-slate-200 rounded-lg focus:ring-1 focus:ring-emerald-500 focus:outline-none bg-white font-medium"
                    >
                      {categoriesList.map(c => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  )}
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {bi('Brand', 'ব্র্যান্ড')}
                  </label>
                  <input
                    type="text"
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder={bi('e.g. Apex, Samsung, Teer', 'যেমন Apex, Samsung, Teer')}
                    className="w-full p-2 border border-slate-200 rounded-lg focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Pricing Section */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <span className="font-bold text-slate-800 block">
                  {bi('Pricing Details', 'মূল্য সংক্রান্ত তথ্য')}
                </span>
                <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {bi('Purchase Cost *', 'ক্রয়মূল্য *')}
                    </label>
                    <input
                      type="number"
                      required
                      min="0"
                      value={purchasePrice}
                      onChange={(e) => setPurchasePrice(e.target.value === '' ? '' : Number(e.target.value))}
                      placeholder="100"
                      className="w-full p-2 border border-slate-200 rounded-lg font-mono-num focus:ring-1 focus:ring-emerald-500 focus:outline-none bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {bi('Sale Price *', 'বিক্রয়মূল্য *')}
                    </label>
                    <input
                      type="number"
                      required
                      min="0"
                      value={salePrice}
                      onChange={(e) => setSalePrice(e.target.value === '' ? '' : Number(e.target.value))}
                      placeholder="150"
                      className="w-full p-2 border border-slate-200 rounded-lg font-mono-num font-bold text-emerald-800 focus:ring-1 focus:ring-emerald-500 focus:outline-none bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {bi('Min Safe Price (Floor)', 'সর্বনিম্ন মূল্য (ফ্লোর)')}
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={minSalePrice}
                      onChange={(e) => setMinSalePrice(e.target.value === '' ? '' : Number(e.target.value))}
                      placeholder="120"
                      className="w-full p-2 border border-slate-200 rounded-lg font-mono-num text-rose-800 font-semibold focus:ring-1 focus:ring-rose-500 focus:outline-none bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {bi('Wholesale Price', 'পাইকারি মূল্য')}
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={wholesalePrice}
                      onChange={(e) => setWholesalePrice(e.target.value === '' ? '' : Number(e.target.value))}
                      placeholder="130"
                      className="w-full p-2 border border-slate-200 rounded-lg font-mono-num focus:ring-1 focus:ring-emerald-500 focus:outline-none bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {bi('Unit', 'একক')}
                    </label>
                    <select
                      aria-label={bi('Unit', 'একক')}
                      value={unit}
                      onChange={(e) => setUnit(e.target.value)}
                      className="w-full p-2 border border-slate-200 rounded-lg focus:ring-1 focus:ring-emerald-500 focus:outline-none bg-white"
                    >
                      <option value="pcs">{bi('Pcs', 'পিস')}</option>
                      <option value="kg">{bi('Kg', 'কেজি')}</option>
                      <option value="bag">{bi('Bag', 'ব্যাগ')}</option>
                      <option value="bottle">{bi('Bottle', 'বোতল')}</option>
                      <option value="box">{bi('Box', 'বক্স')}</option>
                      <option value="meter">{bi('Meter', 'মিটার')}</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Stock Details */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                <span className="font-bold text-slate-800 block">
                  {bi('Stock Management', 'স্টক ব্যবস্থাপনা')}
                </span>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {bi('Opening / Current Stock *', 'প্রারম্ভিক / বর্তমান স্টক *')}
                    </label>
                    <input
                      type="number"
                      min="0"
                      disabled={hasVariants}
                      value={hasVariants ? variants.reduce((s, v) => s + (Number(v.stock) || 0), 0) : currentStock}
                      onChange={(e) => setCurrentStock(e.target.value === '' ? '' : Number(e.target.value))}
                      placeholder="20"
                      className="w-full p-2 border border-slate-200 rounded-lg font-mono-num font-bold focus:ring-1 focus:ring-emerald-500 focus:outline-none bg-white disabled:bg-slate-100"
                    />
                    {hasVariants && (
                      <span className="text-[10px] text-blue-600 mt-0.5 block">
                        {bi('Sum of variant stocks', 'সকল ভ্যারিয়েন্ট স্টকের যোগফল')}
                      </span>
                    )}
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {bi('Low Stock Alert', 'লো স্টক সতর্কতা')}
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={minStockAlert}
                      onChange={(e) => setMinStockAlert(e.target.value === '' ? '' : Number(e.target.value))}
                      placeholder="5"
                      className="w-full p-2 border border-slate-200 rounded-lg font-mono-num focus:ring-1 focus:ring-emerald-500 focus:outline-none bg-white"
                    />
                  </div>
                </div>

                {/* Clothing & Apparel Variants Toggle & Matrix Generator */}
                <div className="pt-2 border-t border-slate-200">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={hasVariants}
                      onChange={(e) => setHasVariants(e.target.checked)}
                      className="rounded border-slate-300 text-purple-600 focus:ring-purple-500"
                    />
                    <span className="font-semibold text-slate-800 text-xs flex items-center gap-1.5">
                      <span>{bi('Enable Size & Color Variants', 'সাইজ ও রঙ ভ্যারিয়েন্ট চালু করুন')}</span>
                      <span className="px-1.5 py-0.2 rounded bg-purple-100 text-purple-800 text-[10px] font-bold">
                        {bi('Apparel Matrix', 'অ্যাপারেল ম্যাট্রিক্স')}
                      </span>
                    </span>
                  </label>

                  {hasVariants && (
                    <div className="mt-3">
                      <VariantMatrixGenerator
                        productName={name}
                        category={category}
                        basePurchasePrice={Number(purchasePrice) || 0}
                        baseSalePrice={Number(salePrice) || 0}
                        variants={variants}
                        onChange={setVariants}
                        existingBarcodes={collectUsedBarcodes(products, { productId: editingProduct?.id })}
                      />
                    </div>
                  )}
                </div>
              </div>

              {formError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Modal Action Buttons */}
              <div className="flex justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  {bi('Cancel', 'বাতিল')}
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingProduct}
                  className="px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg shadow-xs cursor-pointer"
                >
                  {isSubmittingProduct
                    ? bi('Saving...', 'সংরক্ষণ হচ্ছে...')
                    : editingProduct
                    ? bi('Save Changes', 'পরিবর্তন সংরক্ষণ করুন')
                    : bi('Save Product', 'পণ্য সংরক্ষণ করুন')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Barcode & Label Print Modal */}
      {barcodeModalProduct && (() => {
        const activeVariant =
          barcodeModalProduct.hasVariants && barcodeModalProduct.variants
            ? barcodeModalProduct.variants.find(v => v.id === selectedVariantId)
            : undefined;
        const targetBarcode = activeVariant?.barcode || barcodeModalProduct.barcode || activeVariant?.sku || barcodeModalProduct.code;
        const targetSku = activeVariant?.sku || barcodeModalProduct.code;
        const targetPrice = activeVariant?.salePrice !== undefined ? activeVariant.salePrice : barcodeModalProduct.salePrice;
        const targetVariantLabel = activeVariant
          ? [activeVariant.color, activeVariant.size].filter(Boolean).join(' / ')
          : undefined;

        const printerCfg = getPrinterSettings(settings);
        const modalLabelConfig: LabelConfig = {
          template: labelTemplate,
          customWidthMm: printerCfg.labelWidthMm,
          customHeightMm: printerCfg.labelHeightMm,
          showShopName: true,
          showShopLogo: Boolean(settings.logoUrl),
          showProductName: true,
          showVariantDetails: true,
          showPrice: true,
          showSku: true,
          showBarcodeNumber: true,
          barcodeFormat: labelFormat,
          copiesPerItem: labelCopies,
        };

        const modalPrintItems = [
          {
            productId: barcodeModalProduct.id,
            variantId: activeVariant?.id,
            productName: barcodeModalProduct.name,
            variantDetails: targetVariantLabel,
            sku: targetSku,
            barcode: targetBarcode,
            price: targetPrice,
            copies: Math.max(1, labelCopies),
          },
        ];

        const targetQrPayload = buildProductQrPayload(
          barcodeModalProduct.id,
          activeVariant?.id,
          targetBarcode
        );

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
            <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4">
              <div className="flex justify-between items-center border-b pb-2">
                <h3 className="font-bold text-sm text-slate-900 truncate pr-2">
                  {barcodeModalProduct.name}
                </h3>
                <button
                  type="button"
                  onClick={() => setBarcodeModalProduct(null)}
                  className="text-slate-400 hover:text-slate-600"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {labelPrintError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{labelPrintError}</span>
                </div>
              )}

              {/* Live Barcode / QR Card */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex flex-col items-center justify-center space-y-1.5 text-center">
                <div className="flex items-center gap-2.5">
                  <ProductThumbnail
                    src={resolveProductImage(barcodeModalProduct, {
                      colorId: activeVariant?.colorId,
                      variantId: activeVariant?.id,
                      colorName: activeVariant?.color,
                    })}
                    alt={barcodeModalProduct.name}
                    colorHex={activeVariant?.color ? inferColorHex(activeVariant.color, activeVariant.colorHex) : undefined}
                    colorName={activeVariant?.color}
                    size="sm"
                  />
                  <div className="text-left">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                      {getBusinessDisplayName(settings)}
                    </span>
                    {targetVariantLabel && (
                      <span className="px-2 py-0.5 bg-purple-100 text-purple-800 rounded text-[10px] font-bold font-mono inline-block mt-0.5">
                        {targetVariantLabel}
                      </span>
                    )}
                  </div>
                </div>
                <BarcodeSvg
                  value={targetBarcode}
                  qrValue={targetQrPayload}
                  width={220}
                  height={labelFormat === 'QR' ? 66 : 52}
                  showText={true}
                  format={labelFormat}
                />
                <div className="flex items-center gap-4 text-xs">
                  <span className="text-[11px] text-slate-500 font-mono">SKU: {targetSku}</span>
                  <span className="font-bold text-emerald-700 font-mono-num">
                    {formatMoney(targetPrice)}
                  </span>
                </div>
              </div>

              {/* Print Options */}
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                {barcodeModalProduct.hasVariants && barcodeModalProduct.variants && barcodeModalProduct.variants.length > 0 && (
                  <div className="col-span-2">
                    <label className="block font-semibold text-slate-700 mb-1">{bi('Variant', 'ভ্যারিয়েন্ট')}</label>
                    <select
                      value={selectedVariantId}
                      onChange={e => setSelectedVariantId(e.target.value)}
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white text-xs"
                    >
                      {barcodeModalProduct.variants.map(v => (
                        <option key={v.id} value={v.id}>
                          {[v.color, v.size].filter(Boolean).join(' / ') || bi('Variant', 'ভ্যারিয়েন্ট')} — {v.sku} ({bi('Stock:', 'স্টক:')} {formatNum(v.stock)})
                        </option>
                      ))}
                      <option value="base">{bi('Base Product', 'মূল পণ্য')} ({barcodeModalProduct.code})</option>
                    </select>
                  </div>
                )}

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{bi('Label Size', 'লেবেলের মাপ')}</label>
                  <select
                    value={labelTemplate}
                    onChange={e => setLabelTemplate(e.target.value as LabelTemplateId)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white text-xs"
                  >
                    <option value="30x20">{bi('30 × 20 mm Roll', '৩০ × ২০ মি.মি. রোল')}</option>
                    <option value="40x30">{bi('40 × 30 mm Roll', '৪০ × ৩০ মি.মি. রোল')}</option>
                    <option value="50x25">{bi('50 × 25 mm Roll', '৫০ × ২৫ মি.মি. রোল')}</option>
                    <option value="50x30">{bi('50 × 30 mm Roll', '৫০ × ৩০ মি.মি. রোল')}</option>
                    <option value="a4_sheet">{bi('A4 Sticker Sheet', 'A4 স্টিকার শিট')}</option>
                    <option value="custom">{bi(`Custom (${formatNum(printerCfg.labelWidthMm)}×${formatNum(printerCfg.labelHeightMm)}mm)`, `কাস্টম (${formatNum(printerCfg.labelWidthMm)}×${formatNum(printerCfg.labelHeightMm)} মি.মি.)`)}</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{bi('Code Format', 'কোড ফরম্যাট')}</label>
                  <select
                    value={labelFormat}
                    onChange={e => setLabelFormat(e.target.value as LabelCodeFormat)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white text-xs"
                  >
                    <option value="CODE128">Code 128</option>
                    <option value="EAN13">EAN-13</option>
                    <option value="QR">{bi('QR Code', 'কিউআর কোড')}</option>
                  </select>
                </div>

                <div className="col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">{bi('Number of Labels', 'লেবেলের সংখ্যা')}</label>
                  <input
                    type="number"
                    min="1"
                    max="200"
                    value={labelCopies}
                    onChange={e => setLabelCopies(Math.max(1, parseInt(e.target.value, 10) || 1))}
                    className="w-full p-2 border border-slate-200 rounded-lg font-mono-num font-bold"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-2 border-t">
                <button
                  type="button"
                  onClick={() => setBarcodeModalProduct(null)}
                  className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  {bi('Close', 'বন্ধ করুন')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLabelPrintError(null);
                    setLabelPreviewPayload(previewProductLabel(modalPrintItems, modalLabelConfig, settings));
                    feedback.showInfo(bi('Label preview ready', 'লেবেল প্রিভিউ প্রস্তুত'), barcodeModalProduct.name, 'product_label_preview');
                  }}
                  className="flex items-center justify-center gap-1.5 flex-1 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 active:scale-95 border border-slate-300 rounded-lg transition-all cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>{bi('Preview', 'প্রিভিউ')}</span>
                </button>
                <button
                  type="button"
                  disabled={isPrintingLabel}
                  onClick={() => {
                    if (isPrintingLabel) return;
                    setLabelPrintError(null);
                    setIsPrintingLabel(true);
                    try {
                      const res = printProductLabel(
                        [{ ...modalPrintItems[0], copies: 1 }],
                        modalLabelConfig,
                        settings
                      );
                      if (res.opened) {
                        feedback.showInfo(
                          bi('Print dialog opened', 'প্রিন্ট ডায়ালগ খোলা হয়েছে'),
                          bi(`Test label for ${barcodeModalProduct.name}`, `${barcodeModalProduct.name}-এর টেস্ট লেবেল`),
                          'product_label_test'
                        );
                      } else if (!res.cancelled) {
                        const msg = res.error || bi('Unable to open browser print dialog.', 'ব্রাউজার প্রিন্ট ডায়ালগ খোলা যায়নি।');
                        setLabelPrintError(msg);
                        feedback.showError(bi('Label Print Failed', 'লেবেল প্রিন্ট ব্যর্থ'), msg);
                      }
                    } catch (err: any) {
                      const msg = err?.message || bi('Unexpected error while preparing test print.', 'টেস্ট প্রিন্ট প্রস্তুত করার সময় অপ্রত্যাশিত ত্রুটি হয়েছে।');
                      setLabelPrintError(msg);
                      feedback.showError(bi('Label Print Failed', 'লেবেল প্রিন্ট ব্যর্থ'), msg);
                    } finally {
                      setIsPrintingLabel(false);
                    }
                  }}
                  className="flex items-center justify-center gap-1 px-3 py-2 text-xs font-bold text-purple-700 bg-purple-50 hover:bg-purple-100 active:scale-95 border border-purple-200 rounded-lg transition-all cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{bi('Test (1)', 'টেস্ট (১)')}</span>
                </button>
                <button
                  type="button"
                  disabled={isPrintingLabel}
                  onClick={() => {
                    if (isPrintingLabel) return;
                    setLabelPrintError(null);
                    setIsPrintingLabel(true);
                    try {
                      const res = printProductLabel(modalPrintItems, modalLabelConfig, settings);
                      if (res.opened) {
                        feedback.showInfo(
                          bi('Print dialog opened', 'প্রিন্ট ডায়ালগ খোলা হয়েছে'),
                          bi(`${formatNum(labelCopies)} label(s) for ${barcodeModalProduct.name}`, `${barcodeModalProduct.name}-এর ${formatNum(labelCopies)}টি লেবেল`),
                          'product_label_print'
                        );
                      } else if (!res.cancelled) {
                        const msg = res.error || bi('Unable to open browser print dialog.', 'ব্রাউজার প্রিন্ট ডায়ালগ খোলা যায়নি।');
                        setLabelPrintError(msg);
                        feedback.showError(bi('Label Print Failed', 'লেবেল প্রিন্ট ব্যর্থ'), msg);
                      }
                    } catch (err: any) {
                      const msg = err?.message || bi('Unexpected error while preparing label print.', 'লেবেল প্রিন্ট প্রস্তুত করার সময় অপ্রত্যাশিত ত্রুটি হয়েছে।');
                      setLabelPrintError(msg);
                      feedback.showError(bi('Label Print Failed', 'লেবেল প্রিন্ট ব্যর্থ'), msg);
                    } finally {
                      setIsPrintingLabel(false);
                    }
                  }}
                  className="flex items-center justify-center gap-1.5 flex-1 py-2 text-xs font-bold text-white bg-purple-600 hover:bg-purple-700 active:scale-95 disabled:opacity-60 rounded-lg shadow-xs transition-all cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{isPrintingLabel ? bi('Preparing...', 'প্রস্তুত হচ্ছে...') : bi('Print Tag', 'ট্যাগ প্রিন্ট')}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setBluetoothLabelPayload({
                      items: modalPrintItems,
                      config: modalLabelConfig,
                    })
                  }
                  title={bi('Print barcode label directly via Bluetooth Thermal Label Printer', 'ব্লুটুথ প্রিন্টারে সরাসরি বারকোড লেবেল প্রিন্ট করুন')}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold text-white bg-[#101B3F] hover:bg-[#1A2A5E] active:scale-95 rounded-lg shadow-xs transition-all cursor-pointer"
                >
                  <Bluetooth className="w-3.5 h-3.5 text-[#5EEAD4]" />
                  <span>{bi('Bluetooth', 'ব্লুটুথ')}</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {labelPreviewPayload && (
        <PrintPreviewModal
          isOpen={Boolean(labelPreviewPayload)}
          title={labelPreviewPayload.title}
          html={labelPreviewPayload.html}
          paperInfo={labelPreviewPayload.paperInfo}
          showScaleGuidance={labelPreviewPayload.showScaleGuidance}
          onClose={() => setLabelPreviewPayload(null)}
        />
      )}

      {bluetoothLabelPayload && (
        <BluetoothLabelPrintModal
          isOpen={Boolean(bluetoothLabelPayload)}
          items={bluetoothLabelPayload.items}
          initialConfig={bluetoothLabelPayload.config}
          onClose={() => setBluetoothLabelPayload(null)}
        />
      )}

      {/* Inline Color Photo Studio Modal for selected Product */}
      {photoManagerProductId && (
        <div
          onClick={() => setPhotoManagerProductId(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-xs overflow-y-auto"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="bg-slate-50 dark:bg-[#0B1428] rounded-2xl shadow-2xl border border-slate-200 dark:border-[#1F3158] w-full max-w-5xl max-h-[90vh] overflow-y-auto p-4 md:p-5 space-y-3 my-4"
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-[#1F3158]">
              <div className="flex items-center gap-2">
                <Camera className="w-5 h-5 text-[#087F8C]" />
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">
                  {bi('Color Photo Manager', 'রঙের ছবি ম্যানেজার')}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                {onOpenCatalogForProduct && (
                  <button
                    type="button"
                    onClick={() => {
                      const pid = photoManagerProductId;
                      setPhotoManagerProductId(null);
                      onOpenCatalogForProduct(pid);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#087F8C]/10 text-[#087F8C] dark:text-[#5EEAD4] text-xs font-bold cursor-pointer"
                  >
                    {bi('Open in Apparel Photo Catalog', 'পোশাকের ফটো ক্যাটালগে খুলুন')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPhotoManagerProductId(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <ColorImageWorkspace
              initialProductId={photoManagerProductId}
              compact
            />
          </div>
        </div>
      )}
    </div>
  );
};
