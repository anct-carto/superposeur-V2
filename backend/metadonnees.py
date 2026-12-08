"""
metadonnees.py - Contenu de la feuille « Métadonnées » de l'export Excel.
"""

# Bloc d'informations générales (libellé, valeur).
INFOS_GENERALES = [
    ("Producteur", "Agence nationale de la cohésion des territoires"),
    ("Contact", "cartographie@anct.gouv.fr"),
    (
        "Sources des typologies",
        "Niveau de centres d'équipements et de services des communes 2025 : Inrae / Caesar - 2025 (typologie des centralités) ; "
        "Grille communale de densité en 7 niveaux : Insee (typologie en 7 classes des communes) ; "
        "Typologie diversité des ruralités (Commune) : Acadie / Magali Talandier (typologie de la diversité des ruralités des communes).",
    ),
]

# Notes de lecture, affichées en haut de la feuille Métadonnées.
NOTES_LECTURE = [
    "Une cellule vide signifie que le programme n'est pas représenté sur la commune.",
    "Le fichier contient l'ensemble des communes du territoire sélectionné, y compris celles qui ne comptent aucun programme de l'ANCT.",
    "Lorsqu'une commune compte plusieurs identifiants pour un même programme, ils sont séparés par un point-virgule.",
]

# Dictionnaire des colonnes : nom exact de la colonne -> description.
DESCRIPTION_COLONNES = {
    "insee_com": "Code INSEE de la commune",
    "lib_com": "Libellé (nom) de la commune",
    "siren_epci": "Numéro SIREN de l'EPCI incluant la commune",
    "insee_arr": "Code INSEE de l'arrondissement incluant la commune",
    "insee_dep": "Code INSEE du département incluant la commune",
    "insee_reg": "Code INSEE de la région incluant la commune",
    "id_crte": "Identifiant du CRTE incluant la commune",
    "niveau_montagne": "Massif montagneux incluant la commune",
    "id_fs": "Identifiant(s) des France services présent(s) sur la commune",
    "id_cde": "Identifiant(s) des Cités de l'emploi présent(s) sur la commune",
    "id_cite": "Identifiant(s) des Cités éducatives présent(s) sur la commune",
    "id_ti": "Identifiant(s) des Territoires d'industrie présent(s) sur la commune",
    "id_site": "Identifiant(s) des Sites clés en main présent(s) sur la commune",
    "id_acv": "Identifiant(s) des Actions cœur de ville présent(s) sur la commune",
    "id_acv2": "Identifiant(s) des Entrées de ville présent(s) sur la commune",
    "id_pvd": "Identifiant(s) des Petites villes de demain présent(s) sur la commune",
    "id_va": "Identifiant(s) des Villages d'avenir présent(s) sur la commune",
    "id_fabp": "Identifiant(s) des Fabriques prospectives présent(s) sur la commune",
    "id_manup": "Identifiant(s) des Manufactures de proximité présent(s) sur la commune",
    "id_ami": "Identifiant(s) d'Avenir montagne ingénierie présent(s) sur la commune",
    "id_amm": "Identifiant(s) d'Avenir montagne mobilités présent(s) sur la commune",
    "id_fabt": "Identifiant(s) des Fabriques de territoires présent(s) sur la commune",
    "id_pao": "Identifiant(s) des Projets d'appui opérationnel présent(s) sur la commune",
    "id_frla": "Identifiant(s) du Fonds de restructuration des locaux d'activité présent(s) sur la commune",
    "id_comrur": "Identifiant(s) des Commerces ruraux présent(s) sur la commune",
    "id_ptzc": "Identifiant(s) des Plans de transformation des zones commerciales présent(s) sur la commune",
    "id_tec": "Identifiant(s) des Territoires d'engagement présent(s) sur la commune",
    "id_qp": "Identifiant(s) des quartiers prioritaires de la politique de la ville présent(s) sur la commune",
    "Niveau de centres d'équipements et de services des communes 2025": "Classe de la typologie incluant la commune",
    "Grille communale de densité en 7 niveaux": "Classe de la typologie incluant la commune",
    "Typologie diversité des ruralités (Commune)": "Classe de la typologie incluant la commune",
}