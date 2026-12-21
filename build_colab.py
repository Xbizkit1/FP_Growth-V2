"""Generate the standalone BasketIQ Colab notebook."""
import json
from pathlib import Path

cells = []

def markdown(text):
    cells.append({"cell_type": "markdown", "id": f"cell-{len(cells):03d}", "metadata": {}, "source": text.strip().splitlines(keepends=True)})

def code(text):
    cells.append({"cell_type": "code", "id": f"cell-{len(cells):03d}", "execution_count": None, "metadata": {}, "outputs": [],
                  "source": text.strip().splitlines(keepends=True)})

markdown("""
# BasketIQ — Retail Market Basket Analysis

Explore the Central Convenience Store Philippines synthetic CSV. This notebook
cleans transactions, groups baskets with K-Means, and finds products bought together
with FP-Growth. Results include tables, charts, and suggested business actions.

**How to run**
1. Open this notebook in Google Colab.
2. Select **Runtime → Run all**.
3. When prompted, upload central-convenience-store-ph-synthetic.csv.

The sample is simulated. Its prices and transactions do not represent actual store sales.
""")

markdown("""
## 1. Set up the notebook

Colab includes most libraries used here. Install the pattern-mining library first.
""")
code("""
%pip -q install mlxtend
""")
code("""
import inspect
from pathlib import Path

import numpy as np
import pandas as pd
import matplotlib.pyplot as plt
import seaborn as sns
from IPython.display import display
from sklearn.cluster import KMeans
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import silhouette_score
from mlxtend.frequent_patterns import fpgrowth, association_rules
from mlxtend.preprocessing import TransactionEncoder

sns.set_theme(style="whitegrid")
pd.set_option("display.max_colwidth", 65)
""")

markdown("""
## 2. Load and document the dataset

Upload the CSV when asked. If the named file is already in the Colab working directory,
the notebook loads it automatically. Each row represents a product line in a transaction.
""")
code("""
CSV_NAME = "central-convenience-store-ph-synthetic.csv"

if not Path(CSV_NAME).exists():
    from google.colab import files
    uploaded = files.upload()
    csv_files = [name for name in uploaded if name.lower().endswith(".csv")]
    if CSV_NAME in uploaded:
        CSV_NAME = CSV_NAME
    elif len(csv_files) == 1:
        CSV_NAME = csv_files[0]
    else:
        raise ValueError("Upload one CSV file, or the named Central sample.")

raw = pd.read_csv(CSV_NAME, dtype={"transaction_id": "string", "customer_id": "string"})
print(f"Source file: {CSV_NAME}")
if CSV_NAME == "central-convenience-store-ph-synthetic.csv":
    print("Source: BasketIQ synthetic Central Convenience Store Philippines sample.")
print(f"Raw rows: {len(raw):,} | Columns: {len(raw.columns)}")
display(raw.head())
""")

markdown("""
## 3. Clean the transactions

Remove blank identifiers and products, cancelled or returned transactions, invalid dates,
non-positive quantities or prices, and duplicate product lines. The sample uses
month/day/year dates. Spend is quantity multiplied by unit price in Philippine pesos.
""")
code("""
required = {"transaction_id", "customer_id", "item", "quantity", "unit_price_php", "date", "status"}
missing = required - set(raw.columns)
if missing:
    raise ValueError(f"Missing required columns: {sorted(missing)}")

data = raw.copy()
for column in ["transaction_id", "customer_id", "item", "status"]:
    data[column] = data[column].astype("string").str.strip()

data["date"] = pd.to_datetime(data["date"], format="mixed", errors="coerce")
data["quantity"] = pd.to_numeric(data["quantity"], errors="coerce")
data["unit_price_php"] = pd.to_numeric(data["unit_price_php"], errors="coerce")

valid = (
    data[["transaction_id", "customer_id", "item"]].notna().all(axis=1)
    & data[["transaction_id", "customer_id", "item"]].ne("").all(axis=1)
    & ~data["status"].str.lower().isin(["cancelled", "canceled", "returned", "refunded", "void"])
    & data["date"].notna()
    & data["quantity"].gt(0)
    & data["unit_price_php"].gt(0)
).fillna(False)

invalid_count = int((~valid).sum())
data = data.loc[valid].copy()
before_dedup = len(data)
data = data.drop_duplicates()
duplicate_count = before_dedup - len(data)
if data.empty:
    raise ValueError("No valid rows remain after cleaning.")

data["line_spend_php"] = data["quantity"] * data["unit_price_php"]
print(f"Invalid rows removed: {invalid_count:,}")
print(f"Duplicate rows removed: {duplicate_count:,}")
display(data.head())
""")
code("""
dataset_summary = pd.DataFrame({
    "Measure": ["Clean product rows", "Transactions", "Customers", "First date", "Last date"],
    "Value": [
        f"{len(data):,}", f"{data.transaction_id.nunique():,}",
        f"{data.customer_id.nunique():,}", data.date.min().date(), data.date.max().date()
    ]
})
display(dataset_summary)
""")

markdown("""
## 4. Prepare basket features

One row per transaction is used for clustering. Basket size counts distinct products.
Purchase frequency counts the customer's transactions in this dataset. Recency is the
number of days between each transaction and the latest transaction date.
""")
code("""
customer_check = data.groupby("transaction_id")["customer_id"].nunique()
if customer_check.gt(1).any():
    raise ValueError("A transaction has multiple customer IDs. Review the source data.")

baskets = data.groupby("transaction_id").agg(
    customer_id=("customer_id", "first"),
    date=("date", "max"),
    basket_size=("item", "nunique"),
    total_spend_php=("line_spend_php", "sum")
)
frequency = baskets.groupby("customer_id").size()
baskets["purchase_frequency"] = baskets["customer_id"].map(frequency)
baskets["recency_days"] = (baskets["date"].max().normalize() - baskets["date"].dt.normalize()).dt.days

features = ["basket_size", "total_spend_php", "purchase_frequency", "recency_days"]
display(baskets[features].head())
display(baskets[features].describe().round(2))
""")

markdown("""
## 5. Choose K with the elbow and silhouette methods

Scale the features so that peso amounts do not dominate the distance calculation.
The elbow chart shows within-cluster squared error. Higher silhouette scores indicate
better separation. For larger datasets, the score uses a reproducible sample of up to
1,000 baskets.
""")
code("""
variable_features = [name for name in features if baskets[name].nunique() > 1]
if not variable_features:
    raise ValueError("Clustering requires at least one varying feature.")

scaler = StandardScaler()
X = scaler.fit_transform(baskets[variable_features])
max_k = min(6, len(baskets) - 1, len(np.unique(X, axis=0)))
if max_k < 2:
    raise ValueError("At least three baskets and two distinct feature vectors are needed.")

results = []
models = {}
for k in range(2, max_k + 1):
    fitted = KMeans(n_clusters=k, random_state=42, n_init=10).fit(X)
    labels = fitted.labels_
    if len(np.unique(labels)) < 2:
        continue
    score = silhouette_score(X, labels, sample_size=min(1000, len(X)), random_state=42)
    models[k] = fitted
    results.append({"K": k, "Squared error": fitted.inertia_, "Silhouette": score})

evaluation = pd.DataFrame(results)
display(evaluation.round(3))
""")
code("""
fig, axes = plt.subplots(1, 2, figsize=(11, 4))
sns.lineplot(data=evaluation, x="K", y="Squared error", marker="o", ax=axes[0])
axes[0].set_title("Elbow method")
sns.lineplot(data=evaluation, x="K", y="Silhouette", marker="o", ax=axes[1])
axes[1].set_title("Silhouette score")
plt.tight_layout()
plt.show()

# Estimate the elbow from the bend between the endpoints.
ks = evaluation["K"].to_numpy()
errors = evaluation["Squared error"].to_numpy()
if len(ks) > 1 and errors[0] > errors[-1]:
    bend = (errors[0] - errors) / (errors[0] - errors[-1]) - (ks - ks[0]) / (ks[-1] - ks[0])
    elbow_k = int(ks[np.argmax(bend)])
else:
    elbow_k = int(ks[0])

near_elbow = evaluation[(evaluation["K"] - elbow_k).abs() <= 1]
recommended_k = int(near_elbow.loc[near_elbow["Silhouette"].idxmax(), "K"])
print(f"Estimated elbow: {elbow_k} | Recommended K: {recommended_k}")
""")

markdown("""
## 6. Inspect the segments

The recommendation uses the best silhouette within one K of the estimated elbow.
You can change K to any value in the evaluation table and rerun this section onward.
Segment numbers are arbitrary labels. Profiles describe average basket behavior.
""")
code("""
K = recommended_k
if K not in models:
    raise ValueError(f"Choose K from {list(models)}")

baskets["segment"] = models[K].labels_ + 1
profiles = baskets.groupby("segment").agg(
    baskets=("basket_size", "size"),
    avg_size=("basket_size", "mean"),
    avg_spend_php=("total_spend_php", "mean"),
    avg_frequency=("purchase_frequency", "mean"),
    avg_recency_days=("recency_days", "mean")
)
profiles["share_pct"] = 100 * profiles["baskets"] / len(baskets)
display(profiles.round(2))
""")
code("""
fig, axes = plt.subplots(1, 2, figsize=(12, 4))
profiles["baskets"].plot.bar(ax=axes[0], color="#16877d", rot=0)
axes[0].set_title("Baskets by segment")
axes[0].set_ylabel("Transactions")

profile_features = ["avg_size", "avg_spend_php", "avg_frequency", "avg_recency_days"]
profile_scaled = (profiles[profile_features] - profiles[profile_features].mean()) / profiles[profile_features].std(ddof=0).replace(0, 1)
sns.heatmap(profile_scaled, annot=True, fmt=".1f", cmap="RdYlBu_r", center=0, ax=axes[1])
axes[1].set_title("Relative segment profiles")
plt.tight_layout()
plt.show()

for segment, row in profiles.iterrows():
    print(f"Segment {segment}: {row['baskets']:,.0f} baskets, "
          f"PHP {row['avg_spend_php']:,.2f} average spend, "
          f"{row['avg_size']:.1f} products per basket.")
""")

markdown("""
## 7. Encode baskets and mine association rules

The one-hot matrix records whether each product appears in each basket.

- **Support** is the share of baskets containing the combination.
- **Confidence** is the share of baskets with the first item that also contain the second.
- **Lift** compares confidence with the second item's overall frequency. Above 1 indicates positive association.

Adjust the thresholds below to explore more or fewer patterns.
""")
code("""
MIN_SUPPORT = 0.02
MIN_CONFIDENCE = 0.10
MAX_ITEMSET_LENGTH = 3

def encode_baskets(lines):
    lists = lines.groupby("transaction_id")["item"].unique().tolist()
    encoder = TransactionEncoder()
    values = encoder.fit(lists).transform(lists, sparse=True)
    return pd.DataFrame.sparse.from_spmatrix(values, columns=encoder.columns_)

def mine_rules(matrix):
    if matrix.empty:
        return pd.DataFrame(), pd.DataFrame()
    itemsets = fpgrowth(matrix, min_support=MIN_SUPPORT, use_colnames=True,
                        max_len=MAX_ITEMSET_LENGTH)
    if itemsets.empty or not itemsets["itemsets"].map(len).ge(2).any():
        return itemsets, pd.DataFrame()
    kwargs = {"metric": "confidence", "min_threshold": MIN_CONFIDENCE}
    # Some mlxtend versions accept the number of baskets explicitly.
    if "num_itemsets" in inspect.signature(association_rules).parameters:
        kwargs["num_itemsets"] = len(matrix)
    rules = association_rules(itemsets, **kwargs)
    return itemsets, rules.sort_values(["lift", "confidence"], ascending=False)

def readable_rules(rules):
    if rules.empty:
        return pd.DataFrame()
    view = rules[["antecedents", "consequents", "support", "confidence", "lift"]].copy()
    for column in ["antecedents", "consequents"]:
        view[column] = view[column].map(lambda items: " + ".join(sorted(items)))
    return view.round(3)

matrix = encode_baskets(data)
print(f"One-hot matrix: {matrix.shape[0]:,} baskets × {matrix.shape[1]:,} products")
itemsets, rules = mine_rules(matrix)
display(readable_rules(rules).head(15))
""")

markdown("""
## 8. Visualize overall patterns

The charts highlight popular products, frequent combinations, and rules with high lift.
Check support alongside lift because rare combinations can have high lift.
""")
code("""
fig, axes = plt.subplots(1, 2, figsize=(13, 5))
top_products = data.groupby("item")["transaction_id"].nunique().nlargest(8).sort_values()
top_products.plot.barh(ax=axes[0], color="#16877d")
axes[0].set_title("Products in most baskets")
axes[0].set_xlabel("Baskets")

pairs = itemsets[itemsets["itemsets"].map(len).eq(2)].nlargest(8, "support").copy()
if pairs.empty:
    axes[1].text(0.5, 0.5, "No pairs meet support", ha="center")
else:
    pairs["pair"] = pairs["itemsets"].map(lambda x: " + ".join(sorted(x)))
    pairs.set_index("pair")["support"].sort_values().plot.barh(ax=axes[1], color="#ef8245")
axes[1].set_title("Frequent product pairs")
axes[1].set_xlabel("Support")
plt.tight_layout()
plt.show()
""")
code("""
if rules.empty:
    print("No rules meet the current thresholds.")
else:
    top = readable_rules(rules.head(8)).copy()
    top["rule"] = top["antecedents"] + " → " + top["consequents"]
    plt.figure(figsize=(10, 5))
    sns.barplot(data=top, x="lift", y="rule", color="#16877d")
    plt.axvline(1, color="gray", linestyle="--")
    plt.title("Highest-lift rules")
    plt.tight_layout()
    plt.show()
""")

markdown("""
## 9. Find rules within each segment

Each segment gets its own one-hot matrix and rules. Support is measured against the
number of baskets in that segment. Select a segment below to inspect its rules.
""")
code("""
segment_results = {}
for segment in sorted(baskets["segment"].unique()):
    transaction_ids = baskets.index[baskets["segment"].eq(segment)]
    lines = data[data["transaction_id"].isin(transaction_ids)]
    segment_matrix = encode_baskets(lines)
    segment_itemsets, segment_rules = mine_rules(segment_matrix)
    segment_results[segment] = {"itemsets": segment_itemsets, "rules": segment_rules}

segment_summary = pd.DataFrame([
    {"Segment": segment, "Baskets": int(profiles.loc[segment, "baskets"]),
     "Frequent itemsets": len(result["itemsets"]), "Rules": len(result["rules"])}
    for segment, result in segment_results.items()
])
display(segment_summary)
""")
code("""
SEGMENT_TO_VIEW = int(segment_summary.iloc[0]["Segment"])
display(readable_rules(segment_results[SEGMENT_TO_VIEW]["rules"]).head(15))
selected_itemsets = segment_results[SEGMENT_TO_VIEW]["itemsets"].copy()
selected_itemsets["itemsets"] = selected_itemsets["itemsets"].map(lambda x: " + ".join(sorted(x)))
display(selected_itemsets.sort_values("support", ascending=False).head(15))
""")

markdown("""
## 10. Business interpretation

Use the strongest qualifying rules to identify ideas for shelf placement or bundles.
These are hypotheses to test. Check stock, margins, and promotion history before acting.
""")
code("""
def explain_top_rule(rule_table, scope):
    if rule_table.empty:
        print(f"{scope}: No rules meet the current thresholds.")
        return
    rule = rule_table.iloc[0]
    first = " and ".join(sorted(rule["antecedents"]))
    second = " and ".join(sorted(rule["consequents"]))
    print(f"{scope}: {first} → {second}")
    print(f"  {rule['confidence']:.1%} of baskets containing {first} also contain {second}.")
    print(f"  Lift is {rule['lift']:.2f}× and support is {rule['support']:.1%}.")
    if rule["lift"] > 1:
        print("  Consider a small bundle or nearby shelf placement test.")
    else:
        print("  This rule has no positive lift. Review other rules before testing.")

explain_top_rule(rules, "All baskets")
for segment, result in segment_results.items():
    explain_top_rule(result["rules"], f"Segment {segment}")
""")

markdown("""
## 11. Export results

The next cell saves the cleaned data, segment profiles, and rules to CSV files.
In Colab, uncomment the download line to download a ZIP of the results.
""")
code("""
import shutil

output = Path("basketiq_results")
output.mkdir(exist_ok=True)
data.to_csv(output / "clean_transactions.csv", index=False)
baskets.to_csv(output / "basket_segments.csv")
profiles.to_csv(output / "segment_profiles.csv")
readable_rules(rules).to_csv(output / "overall_rules.csv", index=False)
def save_itemsets(table, filename):
    view = table.copy()
    if not view.empty:
        view["itemsets"] = view["itemsets"].map(lambda x: " + ".join(sorted(x)))
    view.to_csv(output / filename, index=False)

save_itemsets(itemsets, "overall_itemsets.csv")
for segment, result in segment_results.items():
    readable_rules(result["rules"]).to_csv(output / f"segment_{segment}_rules.csv", index=False)
    save_itemsets(result["itemsets"], f"segment_{segment}_itemsets.csv")
archive = shutil.make_archive("basketiq_results", "zip", output)
print(f"Saved {archive}")
# In Colab: from google.colab import files
# files.download(archive)
""")

notebook = {
    "cells": cells,
    "metadata": {"colab": {"name": "BasketIQ_Colab.ipynb"},
                 "kernelspec": {"name": "python3", "display_name": "Python 3", "language": "python"}},
    "nbformat": 4, "nbformat_minor": 5
}
Path(__file__).with_name("BasketIQ_Colab.ipynb").write_text(
    json.dumps(notebook, ensure_ascii=False, indent=2), encoding="utf-8"
)
