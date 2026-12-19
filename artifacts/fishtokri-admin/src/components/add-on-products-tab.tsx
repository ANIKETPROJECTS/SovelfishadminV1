import { useCallback, useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Edit2, Package, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { ImageUpload } from "@/components/image-upload";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";

type AddOnProduct = {
  _id: string;
  name: string;
  description: string;
  price: number;
  weight: string;
  imageUrl: string;
  compatibleCategories: string[];
  isEnabled: boolean;
  isAvailable: boolean;
  standalonePurchaseAllowed: false;
};

const formSchema = z.object({
  name: z.string().trim().min(1, "Enter a product name").max(120),
  description: z.string().trim().min(1, "Enter a description").max(1000),
  price: z.coerce.number().positive("Enter a price greater than ₹0").max(100000),
  weight: z.string().trim().min(1, "Enter the pack weight").max(100),
  imageUrl: z.string().trim().max(1000),
  compatibleCategories: z.array(z.string()).min(1, "Choose at least one compatible category"),
  isEnabled: z.boolean(),
  isAvailable: z.boolean(),
});

type AddOnFormValues = z.infer<typeof formSchema>;

const emptyForm: AddOnFormValues = {
  name: "",
  description: "",
  price: 225,
  weight: "250g pack",
  imageUrl: "",
  compatibleCategories: [],
  isEnabled: true,
  isAvailable: true,
};

function getToken() {
  return localStorage.getItem("fishtokri_token") || "";
}

async function apiFetch(path: string, options?: RequestInit) {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${getToken()}`,
      ...(options?.headers ?? {}),
    },
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message || `Request failed (${response.status})`);
  }
  return response.json();
}

export function AddOnProductsTab({ subHubId }: { subHubId: string }) {
  const { toast } = useToast();
  const [products, setProducts] = useState<AddOnProduct[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<AddOnProduct | null>(null);
  const form = useForm<AddOnFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: emptyForm,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await apiFetch(`/api/sub-hubs/${encodeURIComponent(subHubId)}/menu/add-on-products`);
      setProducts(Array.isArray(result.addOnProducts) ? result.addOnProducts : []);
      setCategories(Array.isArray(result.categories) ? result.categories : []);
    } catch (error: any) {
      toast({
        title: "Could not load add-on products",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [subHubId, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    form.reset(emptyForm);
    setDialogOpen(true);
  };

  const openEdit = (product: AddOnProduct) => {
    setEditing(product);
    form.reset({
      name: product.name ?? "",
      description: product.description ?? "",
      price: Number(product.price) || 0,
      weight: product.weight ?? "",
      imageUrl: product.imageUrl ?? "",
      compatibleCategories: Array.isArray(product.compatibleCategories) ? product.compatibleCategories : [],
      isEnabled: product.isEnabled !== false,
      isAvailable: product.isAvailable !== false,
    });
    setDialogOpen(true);
  };

  const onSubmit = async (values: AddOnFormValues) => {
    setSaving(true);
    try {
      const endpoint = `/api/sub-hubs/${encodeURIComponent(subHubId)}/menu/add-on-products`;
      const result = await apiFetch(
        editing ? `${endpoint}/${encodeURIComponent(editing._id)}` : endpoint,
        {
          method: editing ? "PUT" : "POST",
          body: JSON.stringify({ ...values, standalonePurchaseAllowed: false }),
        },
      );
      toast({ title: editing ? "Add-on product updated" : "Add-on product created" });
      setDialogOpen(false);
      if (result.addOnProduct) {
        setProducts((current) => editing
          ? current.map((product) => product._id === editing._id ? result.addOnProduct : product)
          : [...current, result.addOnProduct]);
      } else {
        await load();
      }
    } catch (error: any) {
      toast({ title: "Could not save add-on product", description: error.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const updateAvailability = async (product: AddOnProduct, field: "isEnabled" | "isAvailable", value: boolean) => {
    const previous = products;
    setProducts((current) => current.map((item) => item._id === product._id ? { ...item, [field]: value } : item));
    try {
      const result = await apiFetch(
        `/api/sub-hubs/${encodeURIComponent(subHubId)}/menu/add-on-products/${encodeURIComponent(product._id)}`,
        { method: "PUT", body: JSON.stringify({ [field]: value }) },
      );
      if (result.addOnProduct) {
        setProducts((current) => current.map((item) =>
          item._id === product._id ? result.addOnProduct : item,
        ));
      }
    } catch (error: any) {
      setProducts(previous);
      toast({ title: "Could not update add-on status", description: error.message, variant: "destructive" });
    }
  };

  const deleteProduct = async (product: AddOnProduct) => {
    if (!window.confirm(`Delete “${product.name}”? Existing order snapshots will remain unchanged.`)) return;
    try {
      await apiFetch(
        `/api/sub-hubs/${encodeURIComponent(subHubId)}/menu/add-on-products/${encodeURIComponent(product._id)}`,
        { method: "DELETE" },
      );
      setProducts((current) => current.filter((item) => item._id !== product._id));
      toast({ title: "Add-on product deleted" });
    } catch (error: any) {
      toast({ title: "Could not delete add-on product", description: error.message, variant: "destructive" });
    }
  };

  return (
    <section className="space-y-5" data-testid="section-addon-products">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold text-[#162B4D]">Add-on Products</h3>
          <p className="mt-1 text-sm text-gray-500">
            These products are only offered with compatible main products and cannot be purchased alone.
          </p>
        </div>
        <Button onClick={openCreate} className="gap-2" data-testid="button-add-addon-product">
          <Plus className="h-4 w-4" /> Add Add-on
        </Button>
      </div>

      {loading ? (
        <div className="py-12 text-center text-sm text-gray-500" data-testid="status-addon-products-loading">
          Loading add-on products…
        </div>
      ) : products.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50 py-12 text-center" data-testid="status-addon-products-empty">
          <Package className="mx-auto h-8 w-8 text-gray-300" />
          <p className="mt-2 text-sm font-semibold text-gray-700">No add-on products</p>
          <p className="mt-1 text-xs text-gray-500">Add a product that customers can select with an eligible main product.</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {products.map((product) => (
            <article
              key={product._id}
              className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm"
              data-testid={`card-addon-product-${product._id}`}
            >
              <div className="flex gap-3 p-4">
                {product.imageUrl ? (
                  <img src={product.imageUrl} alt={product.name} className="h-20 w-20 shrink-0 rounded-lg border border-gray-100 object-cover" data-testid={`img-addon-product-${product._id}`} />
                ) : (
                  <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-300">
                    <Package className="h-7 w-7" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <h4 className="font-bold text-[#162B4D]" data-testid={`text-addon-name-${product._id}`}>{product.name}</h4>
                  <p className="mt-1 line-clamp-2 text-xs text-gray-500">{product.description}</p>
                  <p className="mt-2 text-sm font-bold text-[#162B4D]" data-testid={`text-addon-price-${product._id}`}>
                    ₹{Number(product.price).toLocaleString("en-IN")} <span className="font-medium text-gray-500">· {product.weight}</span>
                  </p>
                </div>
              </div>
              <div className="space-y-3 border-t border-gray-100 px-4 py-3">
                <div>
                  <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-gray-400">Compatible categories</p>
                  <div className="flex flex-wrap gap-1.5">
                    {product.compatibleCategories.map((category) => (
                      <span key={category} className="rounded-full bg-blue-50 px-2 py-1 text-[10px] font-semibold text-blue-700">
                        {category}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                  <label className="flex items-center gap-2">
                    <Switch
                      checked={product.isEnabled !== false}
                      onCheckedChange={(value) => void updateAvailability(product, "isEnabled", value)}
                      aria-label={`Enable ${product.name}`}
                      data-testid={`switch-addon-enabled-${product._id}`}
                    />
                    Enabled
                  </label>
                  <label className="flex items-center gap-2">
                    <Switch
                      checked={product.isAvailable !== false}
                      onCheckedChange={(value) => void updateAvailability(product, "isAvailable", value)}
                      aria-label={`Mark ${product.name} available`}
                      data-testid={`switch-addon-available-${product._id}`}
                    />
                    Available
                  </label>
                  <div className="ml-auto flex gap-1">
                    <Button variant="ghost" size="icon" onClick={() => openEdit(product)} aria-label={`Edit ${product.name}`} data-testid={`button-edit-addon-${product._id}`}>
                      <Edit2 className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => void deleteProduct(product)} aria-label={`Delete ${product.name}`} data-testid={`button-delete-addon-${product._id}`}>
                      <Trash2 className="h-4 w-4 text-red-500" />
                    </Button>
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Add-on Product" : "Add Add-on Product"}</DialogTitle>
            <DialogDescription>
              Add-ons are hidden from regular listings and are only selectable with compatible main products.
            </DialogDescription>
          </DialogHeader>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Product name</FormLabel>
                      <FormControl><Input {...field} data-testid="input-addon-name" /></FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="price"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Price (₹)</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type="number"
                          min="0.01"
                          step="0.01"
                          onChange={(event) => field.onChange(event.target.value)}
                          data-testid="input-addon-price"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              <FormField
                control={form.control}
                name="weight"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Weight / pack size</FormLabel>
                    <FormControl><Input {...field} placeholder="250g pack" data-testid="input-addon-weight" /></FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="description"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Description</FormLabel>
                    <FormControl><Textarea {...field} rows={3} data-testid="input-addon-description" /></FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="imageUrl"
                render={({ field }) => (
                  <FormItem>
                    <FormControl>
                      <ImageUpload value={field.value} onChange={field.onChange} folder="freshstock/addon-products" label="Product image" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="compatibleCategories"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Compatible main-product categories</FormLabel>
                    <FormControl>
                      <div className="flex flex-wrap gap-2">
                        {categories.map((category) => {
                          const checked = field.value.includes(category);
                          return (
                            <button
                              key={category}
                              type="button"
                              aria-pressed={checked}
                              onClick={() => field.onChange(checked
                                ? field.value.filter((item) => item !== category)
                                : [...field.value, category])}
                              className={`rounded-full border px-3 py-1.5 text-sm transition-colors ${checked ? "border-blue-600 bg-blue-50 font-semibold text-blue-700" : "border-gray-200 text-gray-600 hover:bg-gray-50"}`}
                              data-testid={`button-addon-category-${category.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                            >
                              {category}
                            </button>
                          );
                        })}
                        {categories.length === 0 && <span className="text-xs text-gray-500">No menu categories found. Add categories to this sub-hub first.</span>}
                      </div>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className="grid gap-3 rounded-lg border border-gray-100 bg-gray-50 p-3 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="isEnabled"
                  render={({ field }) => (
                    <FormItem className="flex items-center justify-between gap-3">
                      <FormLabel className="mb-0">Enabled for website recommendations</FormLabel>
                      <FormControl><Switch checked={field.value} onCheckedChange={field.onChange} data-testid="switch-addon-form-enabled" /></FormControl>
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="isAvailable"
                  render={({ field }) => (
                    <FormItem className="flex items-center justify-between gap-3">
                      <FormLabel className="mb-0">Currently available</FormLabel>
                      <FormControl><Switch checked={field.value} onCheckedChange={field.onChange} data-testid="switch-addon-form-available" /></FormControl>
                    </FormItem>
                  )}
                />
              </div>
              <div className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Add-on products are never sold as standalone items.
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
                <Button type="submit" disabled={saving} data-testid="button-save-addon-product">
                  {saving ? "Saving…" : editing ? "Save Changes" : "Add Product"}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
