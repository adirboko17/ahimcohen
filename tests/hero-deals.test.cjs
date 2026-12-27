const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const ts = require('typescript');
function load(file, dependencies = {}) {
  const code = ts.transpileModule(readFileSync(resolve(__dirname, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)(name => {
    assert.ok(name in dependencies, name);
    return dependencies[name];
  }, module, module.exports);
  return module.exports;
}
const quantity = load('../lib/quantity-offers.ts');
const models = load('../lib/admin/models.ts');
const catalog = load('../lib/catalog.ts', { './colors': {}, './category-placement': load('../lib/category-placement.ts') });
const { offerPercentage, storefrontOffers, storefrontOfferSettings, markStorefrontPromotions } = load('../lib/storefront-offers.ts', {
  './admin/models': models, './catalog': catalog, './quantity-offers': quantity,
  './discount-percent': load('../lib/discount-percent.ts'),
});
const { heroDeals } = load('../lib/hero-deals.ts');
const product = extra => ({ id: 'shirt', name: 'חולצה', price: 89, ...extra });

test('a discount percentage ignores agora rounding without overstating other savings', () => {
  assert.equal(offerPercentage({ regular: 279.9, price: 237.92 }), 15);
  assert.equal(offerPercentage({ regular: 299.9, price: 254.92 }), 15);
  assert.equal(offerPercentage({ regular: 100, price: 90 }), 10);
  assert.equal(offerPercentage({ regular: 85, price: 69 }), 18);
});

test('a purchase of two and a single-product discount preserve their own prices and links', () => {
  const id = 'חולצה/א';
  const [card] = heroDeals(storefrontOffers([product({ id, was: 109, deal: [2, 140] })]));
  const [single, bundle] = card.options;
  assert.deepEqual([single.price, single.regular, bundle.price, bundle.regular], [89, 109, 140, 178]);
  assert.equal(single.href, '/p/' + encodeURIComponent(id));
  assert.equal(bundle.href, single.href + '?quantity-offer=1');
  assert.equal(bundle.bundle.quantity, 2);
  assert.equal(bundle.bundle.unitPrice, 70);
});

test('a discounted catalog pack is listed once at the pack total', () => {
  const { bundles, discounted } = storefrontOffers([
    product({ name: 'מארז שתי חולצות בייסיק', price: 99, was: 119 }),
    product({ id: 'sale', price: 79.9, was: 100 }),
  ]);
  assert.equal(bundles.length, 1);
  assert.equal(bundles[0].price, 99);
  assert.equal(bundles[0].bundle.kind, 'pack');
  assert.equal(discounted.length, 1);
  assert.equal(discounted[0].price, 79.9);
});

test('regular packs, invalid comparators and sold-out products are excluded', () => {
  assert.deepEqual(heroDeals(storefrontOffers([
    product({}), product({ was: 80 }), product({ price: NaN, was: 100 }),
    product({ was: 100, choices: [{ available: false }] }),
    product({ name: 'מארז שתי חולצות ב־89 ₪' }),
    product({ deal: [2, 178] }),
  ])), []);
});

test('active bundles require a synced sellable variation and replace only the matching quantity', () => {
  const item = product({ deal: [2, 160], choices: [{ id: 'm', available: true }, { id: 'l', available: false }] });
  const tier = (id, quantity, total, active = true) => ({ id, items: [[item.id, quantity]], total, active, sourceVariantIds: ['m'] });
  const settings = storefrontOfferSettings({ hiddenQuantityOffers: [], offers: [], bundles: [
    tier('triple', 3, 210), tier('pair', 2, 145), tier('inactive', 4, 260, false),
    tier('unmapped', 5, 300), tier('no-discount', 6, 534), tier('no-stock', 7, 400),
  ] });
  const products = [item, ...['triple', 'pair', 'inactive', 'no-discount', 'no-stock'].map(id => ({
    id: 'bundle-cart-' + id, bundleSourceId: item.id, choices: [{ available: true, sourceVariantId: id === 'no-stock' ? 'l' : 'm' }],
  }))];
  const listings = storefrontOffers([item], id => products.find(product => product.id === id), settings);
  assert.equal(listings.bundles.length, 1);
  assert.deepEqual(listings.bundles[0].options.map(({ href }) => href), ['/p/shirt?bundle=pair', '/p/shirt?bundle=triple']);
  assert.deepEqual(heroDeals(listings), listings.bundles);
  assert.deepEqual(storefrontOffers([item], undefined, settings).bundles.map(({ href }) => href), ['/p/shirt?quantity-offer=1']);
});

test('promotion badges follow valid offers on both the source and linked pack page', () => {
  const products = [
    product({ id: 'pair-source' }), product({ id: 'pair', price: 140 }),
    product({ id: 'regular' }), product({ id: 'size-sale', saleVariant: { price: 80, regular: 95 } }),
    product({ id: 'sold-out', was: 99, choices: [{ available: false }] }),
    product({ id: 'hidden', quantityOfferHidden: true, deal: [2, 140] }),
  ];
  const settings = { featuredBundles: [{ productId: 'pair-source', id: 'two', quantity: 2, linkedProductId: 'pair' }] };
  assert.deepEqual(markStorefrontPromotions(products, settings).map(p => p.promotion),
    ['quantity', 'quantity', undefined, 'sale', undefined, undefined]);
});

test('home features both offer types even when one type fills the limit', () => {
  const products = Array.from({ length: 10 }, (_, i) => product({ id: String(i), was: 100 }));
  const deals = heroDeals(storefrontOffers([...products, product({ deal: [2, 140] })]));
  assert.equal(deals.length, 7);
  assert.equal(deals[0].href, '/p/0');
  assert.equal(deals[1].bundle.quantity, 2);
});

test('a promotion appears on the offers page only when that option is on', () => {
  const fleece = product({ id: 'fleece', name: 'ג׳קט פליז', price: 100 });
  const shirt = product({ id: 'shirt', price: 80, was: 100 });
  const promo = {
    unit: 'fixed', amount: 16, scope: 'product', productId: 'fleece', category: '',
    excludeBundles: false, excludeSale: false, automatic: true, label: '16 ₪',
  };
  const shown = storefrontOffers([fleece, shirt], undefined, { offerPagePromotions: [promo] });
  assert.deepEqual(shown.discounted.map(({ product, price, regular }) => [product.id, price, regular, product.promoLabel]), [
    ['shirt', 80, 100, undefined],
    ['fleece', 84, 100, '16 ₪'],
  ]);
  const hidden = storefrontOffers([shirt], undefined, { hiddenOfferProductIds: ['shirt'] });
  assert.equal(hidden.discounted.length, 0);
  const site = {
    unit: 'percent', amount: 10, scope: 'all', productId: '', category: '',
    excludeBundles: false, excludeSale: false, automatic: true, label: '10%',
  };
  const kept = storefrontOffers([fleece], undefined, {
    offerPagePromotions: [site, promo], ownedAutomaticProductIds: ['fleece'],
  });
  assert.equal(kept.discounted[0].price, 84);
});

test('a discounted size uses its own original price and is preselected on the product page', () => {
  const item = product({ price: 59, saleVariant: { price: 79, regular: 99, color: 'כחול', size: 'L' } });
  const [deal] = storefrontOffers([item]).discounted;
  assert.deepEqual([deal.price, deal.regular], [79, 99]);
  assert.equal(deal.href, '/p/shirt?color=' + encodeURIComponent('כחול') + '&size=L');
});
